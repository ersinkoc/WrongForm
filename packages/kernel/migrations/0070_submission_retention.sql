SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.submission_retention_runs (
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  submission_id text NOT NULL,
  form_id text NOT NULL,
  publication_id text NOT NULL,
  action text NOT NULL CHECK (action IN ('anonymize', 'delete')),
  after_days bigint NOT NULL CHECK (after_days BETWEEN 1 AND 9007199254740991),
  started_at timestamptz NOT NULL DEFAULT now(),
  file_cursor text,
  completed_at timestamptz,
  PRIMARY KEY (tenant_id, submission_id, action)
);
CREATE INDEX submission_retention_pending_idx ON core.submission_retention_runs (submission_id, tenant_id) WHERE completed_at IS NULL;
ALTER TABLE core.submission_retention_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.submission_retention_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.submission_retention_runs
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
GRANT SELECT ON core.submission_retention_runs TO wrongform_app;

CREATE FUNCTION core.lock_submissions_for_redaction(p_tenant text, p_ids text[])
RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog
AS $lock$
BEGIN
  -- Respondent submission writes acquire the session lock before writing a response.
  PERFORM rs.id FROM core.respondent_sessions rs
  WHERE rs.tenant_id = p_tenant AND EXISTS (
    SELECT 1 FROM core.submissions s
    WHERE s.tenant_id = p_tenant AND s.id = ANY(p_ids) AND s.session_id = rs.id
  ) ORDER BY rs.id FOR UPDATE;

  PERFORM s.id FROM core.submissions s
  WHERE s.tenant_id = p_tenant AND s.id = ANY(p_ids) ORDER BY s.id FOR UPDATE;
END
$lock$;
REVOKE ALL ON FUNCTION core.lock_submissions_for_redaction(text, text[]) FROM PUBLIC;

CREATE FUNCTION core.redact_submissions(p_tenant text, p_ids text[])
RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog
AS $redaction$
BEGIN
  WITH closed_sessions AS (
    UPDATE core.respondent_sessions rs SET
      initial_values = '{}', locked_keys = '{}', link_context = '{"prefill":{},"url":{}}',
      verified = '{}', ip_hash = NULL, ua_hash = NULL, resume_token_hash = NULL,
      expires_at = LEAST(rs.expires_at, GREATEST(clock_timestamp(), rs.started_at + interval '1 microsecond'))
    WHERE rs.tenant_id = p_tenant AND EXISTS (
      SELECT 1 FROM core.submissions s
      WHERE s.tenant_id = p_tenant AND s.id = ANY(p_ids) AND s.session_id = rs.id
    ) AND NOT EXISTS (
      SELECT 1 FROM core.submissions s
      WHERE s.tenant_id = p_tenant AND s.session_id = rs.id AND NOT (s.id = ANY(p_ids))
    )
    RETURNING rs.id
  ), discarded_drafts AS (
    DELETE FROM core.respondent_drafts d USING closed_sessions rs
    WHERE d.tenant_id = p_tenant AND d.session_id = rs.id
  )
  DELETE FROM core.respondent_verifications v USING closed_sessions rs
  WHERE v.tenant_id = p_tenant AND v.session_id = rs.id;

  UPDATE core.submissions s SET
    "values" = COALESCE((SELECT jsonb_object_agg(k, 'null'::jsonb) FROM jsonb_object_keys(s."values") AS keys(k)), '{}'),
    meta = '{}', tags = '{}', encrypted_values = NULL, key_version = NULL, respondent_email = NULL,
    verified_email_hash = NULL, verified_phone_hash = NULL, edit_token_hash = NULL, edit_token_expires_at = NULL,
    link_id = NULL, session_id = NULL, anonymized_at = statement_timestamp(), updated_at = statement_timestamp()
  WHERE s.tenant_id = p_tenant AND s.id = ANY(p_ids);

  UPDATE core.submission_events h SET
    data = CASE WHEN h.type IN ('created', 'note', 'edited', 'tagged') THEN '{}' ELSE h.data END,
    actor = CASE WHEN h.actor->>'type' = 'respondent' THEN '{"type":"respondent","id":null}' ELSE h.actor END
  WHERE h.tenant_id = p_tenant AND h.submission_id = ANY(p_ids)
    AND (h.type IN ('created', 'note', 'edited', 'tagged') OR h.actor->>'type' = 'respondent');

  DELETE FROM core.submission_correction_requests c
  WHERE c.tenant_id = p_tenant AND c.submission_id = ANY(p_ids);

  WITH redacted AS (
    UPDATE core.outbox o SET payload =
      jsonb_set(
        CASE WHEN o.type = 'submission.created' THEN jsonb_set(jsonb_set(o.payload, '{data,values}', '{}'), '{data,meta}', '{}')
          WHEN o.type = 'submission.tagged' THEN jsonb_set(o.payload, '{data}', '{"added":[],"removed":[]}')
          ELSE o.payload END,
        '{actor,id}', CASE WHEN o.payload #>> '{actor,type}' = 'respondent' THEN 'null'::jsonb ELSE COALESCE(o.payload #> '{actor,id}', 'null'::jsonb) END
      )
    WHERE o.tenant_id = p_tenant
      AND o.payload #>> '{subject,type}' = 'submission' AND (o.payload #>> '{subject,id}') = ANY(p_ids)
      AND (o.type IN ('submission.created', 'submission.tagged') OR o.payload #>> '{actor,type}' = 'respondent')
    RETURNING o.id, o.payload
  )
  UPDATE core.event_deliveries d SET event = r.payload
  FROM redacted r WHERE d.tenant_id = p_tenant AND d.event_id = r.id AND d.event IS NOT NULL;

  -- Dispatch can enqueue an envelope before the outbox row is redacted.
  IF to_regclass('pgboss.job') IS NOT NULL THEN
    EXECUTE $jobs$
      UPDATE pgboss.job j SET data = jsonb_set(j.data, '{event}', o.payload)
      FROM core.outbox o
      WHERE o.tenant_id = $1 AND (o.payload #>> '{subject,id}') = ANY($2) AND o.payload #>> '{subject,type}' = 'submission'
        AND (o.type IN ('submission.created', 'submission.tagged') OR o.payload #>> '{actor,type}' = 'respondent')
        AND j.name LIKE 'evt.%' AND j.data #>> '{event,tenantId}' = $1 AND j.data #>> '{event,id}' = o.id
    $jobs$ USING p_tenant, p_ids;
  END IF;

  UPDATE core.files f SET status = 'deleted', name = 'attachment', sha256 = NULL, scan = NULL, meta = '{}'
  WHERE f.tenant_id = p_tenant AND f.owner_type = 'submission' AND f.owner_id = ANY(p_ids);

  UPDATE core.uploads u SET metadata = '{}'
  FROM core.files f
  WHERE f.tenant_id = p_tenant AND f.owner_id = ANY(p_ids)
    AND f.owner_type = 'submission' AND u.tenant_id = p_tenant AND u.file_id = f.id;
END
$redaction$;
REVOKE ALL ON FUNCTION core.redact_submissions(text, text[]) FROM PUBLIC;

CREATE OR REPLACE FUNCTION core.apply_privacy_erasure(p_tenant text, p_request text, p_event text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $erasure$
DECLARE
  target_ids text[];
BEGIN
  IF p_tenant IS DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), '') THEN RETURN FALSE; END IF;
  PERFORM r.id FROM core.gdpr_requests r
  JOIN core.tenants t ON t.id = r.tenant_id AND t.status = 'active'
  JOIN core.memberships m ON m.tenant_id = r.tenant_id AND m.user_id = r.prepared_by AND m.status = 'active'
  JOIN core.roles g ON g.tenant_id = m.tenant_id AND g.id = m.role_id AND g.archived_at IS NULL
  WHERE r.tenant_id = p_tenant AND r.id = p_request AND r.kind = 'erase' AND r.status = 'processing'
    AND r.prepared_by_kind = 'user' AND r.erase_event_id = p_event AND r.erase_applied_at IS NULL
    AND 'gdpr:manage' = ANY(g.permissions) FOR UPDATE OF r;
  IF NOT FOUND THEN RETURN FALSE; END IF;

  SELECT ARRAY(SELECT e.submission_id FROM core.gdpr_erase_targets e
    WHERE e.tenant_id = p_tenant AND e.request_id = p_request ORDER BY e.submission_id) INTO target_ids;
  PERFORM core.lock_submissions_for_redaction(p_tenant, target_ids);

  IF EXISTS (
    SELECT 1 FROM core.gdpr_erase_targets e JOIN core.submissions s
      ON s.tenant_id = e.tenant_id AND s.id = e.submission_id
    WHERE e.tenant_id = p_tenant AND e.request_id = p_request
      AND (s.revision <> e.revision OR s.anonymized_at IS NOT NULL)
  ) THEN RETURN FALSE;
  END IF;

  PERFORM core.redact_submissions(p_tenant, target_ids);
  DELETE FROM core.secrets WHERE tenant_id = p_tenant AND owner = 'core-gdpr' AND name = p_request;
  UPDATE core.gdpr_requests SET erase_applied_at = statement_timestamp() WHERE tenant_id = p_tenant AND id = p_request;
  RETURN TRUE;
END
$erasure$;

RESET ROLE;
