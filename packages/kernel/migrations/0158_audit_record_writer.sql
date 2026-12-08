SET LOCAL ROLE wrongform_platform;

CREATE FUNCTION core.write_audit_record(
  audit_id text, scope_id text, event_id text, event_time timestamptz, entry_actor jsonb,
  entry_action text, entry_subject_type text, entry_subject_id text, entry_data jsonb
) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog
AS $$
DECLARE
  conflict_schema text;
  conflict_table text;
  conflict_constraint text;
BEGIN
  WITH assigned AS (
    INSERT INTO core.audit_seq (tenant_key, last_seq)
    SELECT COALESCE(scope_id, ''), 1
    WHERE event_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM core.audit_log WHERE tenant_id IS NOT DISTINCT FROM scope_id AND source_event_id = event_id
    )
    ON CONFLICT (tenant_key) DO UPDATE SET last_seq = audit_seq.last_seq + 1
    RETURNING last_seq
  )
  INSERT INTO core.audit_log (id, tenant_id, source_event_id, seq, occurred_at, actor, action, subject_type, subject_id, data)
  SELECT audit_id, scope_id, event_id, last_seq, COALESCE(event_time, clock_timestamp()),
    entry_actor, entry_action, entry_subject_type, entry_subject_id, entry_data
  FROM assigned;
EXCEPTION WHEN unique_violation THEN
  GET STACKED DIAGNOSTICS conflict_schema = SCHEMA_NAME, conflict_table = TABLE_NAME, conflict_constraint = CONSTRAINT_NAME;
  IF conflict_schema = 'core' AND (
      (conflict_table = 'audit_log' AND conflict_constraint = 'audit_log_source_event_id_key')
      OR (conflict_table = 'audit_log_event_keys' AND conflict_constraint = 'audit_log_event_keys_source_event_id_key')
    ) THEN
    RETURN;
  END IF;
  RAISE;
END;
$$;

REVOKE ALL ON FUNCTION core.write_audit_record(text, text, text, timestamptz, jsonb, text, text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.write_audit_record(text, text, text, timestamptz, jsonb, text, text, text, jsonb) TO wrongform_app;

RESET ROLE;
