SET LOCAL ROLE wrongform_platform;

CREATE FUNCTION core.apply_assigned_privacy_erasure(p_tenant text, p_request text, p_event text, p_ref text, p_actor text)
RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog
AS $erasure$
DECLARE
  target_ids text[];
BEGIN
  IF p_tenant IS DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), '') THEN RETURN FALSE; END IF;
  PERFORM owner.tenant_id FROM core.dedicated_database_owner owner
  JOIN core.tenants t ON t.id = owner.tenant_id AND t.status = 'active'
  WHERE owner.tenant_id = p_tenant AND owner.target_ref = p_ref FOR SHARE OF owner, t;
  IF NOT FOUND THEN RETURN FALSE; END IF;

  PERFORM r.id FROM core.gdpr_requests r
  WHERE r.tenant_id = p_tenant AND r.id = p_request AND r.kind = 'erase' AND r.status = 'processing'
    AND r.prepared_by_kind = 'user' AND r.prepared_by = p_actor
    AND r.erase_event_id = p_event AND r.erase_applied_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN FALSE; END IF;

  SELECT ARRAY(SELECT e.submission_id FROM core.gdpr_erase_targets e
    WHERE e.tenant_id = p_tenant AND e.request_id = p_request ORDER BY e.submission_id) INTO target_ids;
  PERFORM core.lock_submissions_for_redaction(p_tenant, target_ids);
  IF EXISTS (
    SELECT 1 FROM core.gdpr_erase_targets e JOIN core.submissions s
      ON s.tenant_id = e.tenant_id AND s.id = e.submission_id
    WHERE e.tenant_id = p_tenant AND e.request_id = p_request
      AND (s.revision <> e.revision OR s.anonymized_at IS NOT NULL)
  ) THEN RETURN FALSE; END IF;

  PERFORM core.redact_submissions(p_tenant, target_ids);
  UPDATE core.gdpr_requests SET erase_applied_at = statement_timestamp() WHERE tenant_id = p_tenant AND id = p_request;
  RETURN TRUE;
END
$erasure$;

REVOKE ALL ON FUNCTION core.apply_assigned_privacy_erasure(text,text,text,text,text) FROM PUBLIC;

RESET ROLE;
