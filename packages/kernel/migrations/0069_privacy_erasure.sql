SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.gdpr_requests ADD CONSTRAINT gdpr_requests_tenant_id_key UNIQUE (tenant_id, id);
ALTER TABLE core.gdpr_requests ADD COLUMN erase_event_id text CHECK (erase_event_id ~ '^evt_[0-9A-HJKMNP-TV-Z]{26}$');
ALTER TABLE core.gdpr_requests ADD COLUMN erase_applied_at timestamptz;
ALTER TABLE core.gdpr_requests ADD COLUMN erase_file_cursor text CHECK (erase_file_cursor ~ '^fil_[0-9A-HJKMNP-TV-Z]{26}$');
ALTER TABLE core.gdpr_requests ADD CONSTRAINT gdpr_requests_erase_state_check CHECK (
  (erase_event_id IS NULL OR kind = 'erase')
  AND (erase_applied_at IS NULL OR erase_event_id IS NOT NULL)
  AND (erase_file_cursor IS NULL OR erase_applied_at IS NOT NULL)
);
GRANT UPDATE (erase_event_id, erase_file_cursor) ON core.gdpr_requests TO wrongform_app;

CREATE TABLE core.gdpr_erase_targets (
  tenant_id text NOT NULL,
  request_id text NOT NULL,
  submission_id text NOT NULL,
  revision bigint NOT NULL CHECK (revision > 0),
  PRIMARY KEY (tenant_id, request_id, submission_id),
  FOREIGN KEY (tenant_id, request_id) REFERENCES core.gdpr_requests (tenant_id, id),
  FOREIGN KEY (tenant_id, submission_id) REFERENCES core.submissions (tenant_id, id)
);
CREATE INDEX gdpr_erase_targets_submission_idx ON core.gdpr_erase_targets (tenant_id, submission_id);
ALTER TABLE core.gdpr_erase_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.gdpr_erase_targets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.gdpr_erase_targets
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
GRANT SELECT, INSERT, DELETE ON core.gdpr_erase_targets TO wrongform_app;

CREATE FUNCTION core.apply_privacy_erasure(p_tenant text, p_request text, p_event text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $erasure$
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

  -- Respondent submission writes acquire the session lock before writing a response.
  PERFORM rs.id FROM core.respondent_sessions rs
  WHERE rs.tenant_id = p_tenant AND EXISTS (
    SELECT 1 FROM core.gdpr_erase_targets e JOIN core.submissions s
      ON s.tenant_id = e.tenant_id AND s.id = e.submission_id
    WHERE e.tenant_id = p_tenant AND e.request_id = p_request AND s.session_id = rs.id
  ) ORDER BY rs.id FOR UPDATE;

  PERFORM s.id FROM core.gdpr_erase_targets e JOIN core.submissions s
    ON s.tenant_id = e.tenant_id AND s.id = e.submission_id
  WHERE e.tenant_id = p_tenant AND e.request_id = p_request ORDER BY s.id FOR UPDATE OF s;

  IF EXISTS (
    SELECT 1 FROM core.gdpr_erase_targets e JOIN core.submissions s
      ON s.tenant_id = e.tenant_id AND s.id = e.submission_id
    WHERE e.tenant_id = p_tenant AND e.request_id = p_request
      AND (s.revision <> e.revision OR s.anonymized_at IS NOT NULL)
  ) THEN RETURN FALSE;
  END IF;

  WITH closed_sessions AS (
    UPDATE core.respondent_sessions rs SET
      initial_values = '{}', locked_keys = '{}', link_context = '{"prefill":{},"url":{}}',
      verified = '{}', ip_hash = NULL, ua_hash = NULL, resume_token_hash = NULL,
      expires_at = LEAST(rs.expires_at, GREATEST(clock_timestamp(), rs.started_at + interval '1 microsecond'))
    WHERE rs.tenant_id = p_tenant AND EXISTS (
      SELECT 1 FROM core.gdpr_erase_targets e JOIN core.submissions s
        ON s.tenant_id = e.tenant_id AND s.id = e.submission_id
      WHERE e.tenant_id = p_tenant AND e.request_id = p_request AND s.session_id = rs.id
    ) AND NOT EXISTS (
      SELECT 1 FROM core.submissions s
      WHERE s.tenant_id = p_tenant AND s.session_id = rs.id AND NOT EXISTS (
        SELECT 1 FROM core.gdpr_erase_targets e
        WHERE e.tenant_id = p_tenant AND e.request_id = p_request AND e.submission_id = s.id
      )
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
  FROM core.gdpr_erase_targets e
  WHERE e.tenant_id = p_tenant AND e.request_id = p_request AND s.tenant_id = p_tenant AND s.id = e.submission_id;

  UPDATE core.submission_events h SET
    data = CASE WHEN h.type IN ('created', 'note', 'edited', 'tagged') THEN '{}' ELSE h.data END,
    actor = CASE WHEN h.actor->>'type' = 'respondent' THEN '{"type":"respondent","id":null}' ELSE h.actor END
  FROM core.gdpr_erase_targets e
  WHERE e.tenant_id = p_tenant AND e.request_id = p_request AND h.tenant_id = p_tenant AND h.submission_id = e.submission_id
    AND (h.type IN ('created', 'note', 'edited', 'tagged') OR h.actor->>'type' = 'respondent');

  DELETE FROM core.submission_correction_requests c USING core.gdpr_erase_targets e
  WHERE e.tenant_id = p_tenant AND e.request_id = p_request AND c.tenant_id = p_tenant AND c.submission_id = e.submission_id;

  WITH redacted AS (
    UPDATE core.outbox o SET payload =
      jsonb_set(
        CASE WHEN o.type = 'submission.created' THEN jsonb_set(jsonb_set(o.payload, '{data,values}', '{}'), '{data,meta}', '{}')
          WHEN o.type = 'submission.tagged' THEN jsonb_set(o.payload, '{data}', '{"added":[],"removed":[]}')
          ELSE o.payload END,
        '{actor,id}', CASE WHEN o.payload #>> '{actor,type}' = 'respondent' THEN 'null'::jsonb ELSE COALESCE(o.payload #> '{actor,id}', 'null'::jsonb) END
      )
    FROM core.gdpr_erase_targets e
    WHERE e.tenant_id = p_tenant AND e.request_id = p_request AND o.tenant_id = p_tenant
      AND o.payload #>> '{subject,type}' = 'submission' AND o.payload #>> '{subject,id}' = e.submission_id
      AND (o.type IN ('submission.created', 'submission.tagged') OR o.payload #>> '{actor,type}' = 'respondent')
    RETURNING o.id, o.payload
  )
  UPDATE core.event_deliveries d SET event = r.payload
  FROM redacted r WHERE d.tenant_id = p_tenant AND d.event_id = r.id AND d.event IS NOT NULL;

  -- Dispatch can enqueue an envelope before the outbox row is redacted.
  IF to_regclass('pgboss.job') IS NOT NULL THEN
    EXECUTE $jobs$
      UPDATE pgboss.job j SET data = jsonb_set(j.data, '{event}', o.payload)
      FROM core.outbox o JOIN core.gdpr_erase_targets e
        ON e.tenant_id = o.tenant_id AND e.submission_id = (o.payload #>> '{subject,id}')
      WHERE o.tenant_id = $1 AND e.request_id = $2 AND o.payload #>> '{subject,type}' = 'submission'
        AND (o.type IN ('submission.created', 'submission.tagged') OR o.payload #>> '{actor,type}' = 'respondent')
        AND j.name LIKE 'evt.%' AND j.data #>> '{event,tenantId}' = $1 AND j.data #>> '{event,id}' = o.id
    $jobs$ USING p_tenant, p_request;
  END IF;

  UPDATE core.files f SET status = 'deleted', name = 'attachment', sha256 = NULL, scan = NULL, meta = '{}'
  FROM core.gdpr_erase_targets e
  WHERE e.tenant_id = p_tenant AND e.request_id = p_request AND f.tenant_id = p_tenant
    AND f.owner_type = 'submission' AND f.owner_id = e.submission_id;

  UPDATE core.uploads u SET metadata = '{}'
  FROM core.files f JOIN core.gdpr_erase_targets e ON e.tenant_id = f.tenant_id AND e.submission_id = f.owner_id
  WHERE e.tenant_id = p_tenant AND e.request_id = p_request AND f.tenant_id = p_tenant
    AND f.owner_type = 'submission' AND u.tenant_id = p_tenant AND u.file_id = f.id;

  DELETE FROM core.secrets WHERE tenant_id = p_tenant AND owner = 'core-gdpr' AND name = p_request;
  UPDATE core.gdpr_requests SET erase_applied_at = statement_timestamp() WHERE tenant_id = p_tenant AND id = p_request;
  RETURN TRUE;
END
$erasure$;

REVOKE ALL ON FUNCTION core.apply_privacy_erasure(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.apply_privacy_erasure(text, text, text) TO wrongform_app;

RESET ROLE;
