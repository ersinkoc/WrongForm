SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.audit_partition_state (
  singleton boolean PRIMARY KEY CHECK (singleton),
  source_oid text NOT NULL,
  shadow_oid text NOT NULL,
  last_event_id text,
  copy_complete boolean NOT NULL DEFAULT false,
  started_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON core.audit_partition_state FROM PUBLIC, wrongform_app;

CREATE FUNCTION core.sync_audit_partition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  INSERT INTO core.audit_log_next (
    id, tenant_id, seq, occurred_at, actor, action, subject_type, subject_id, data, ip, prev_hash, hash, source_event_id
  )
  SELECT id, tenant_id, seq, occurred_at, actor, action, subject_type, subject_id, data, ip, prev_hash, hash, source_event_id
  FROM audit_partition_inserted;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION core.sync_audit_partition() FROM PUBLIC, wrongform_app;

RESET ROLE;
