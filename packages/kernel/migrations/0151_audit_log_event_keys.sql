SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.audit_log_event_keys (
  id text PRIMARY KEY,
  tenant_id text,
  seq bigint NOT NULL,
  occurred_at timestamptz NOT NULL,
  source_event_id text,
  UNIQUE NULLS NOT DISTINCT (tenant_id, seq),
  UNIQUE (source_event_id)
);

ALTER TABLE core.audit_log_event_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.audit_log_event_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.audit_log_event_keys
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
REVOKE ALL ON core.audit_log_event_keys FROM PUBLIC, wrongform_app;

CREATE TRIGGER audit_log_event_keys_append_only
BEFORE UPDATE OR DELETE OR TRUNCATE ON core.audit_log_event_keys
FOR EACH STATEMENT EXECUTE FUNCTION core.reject_audit_change();

CREATE FUNCTION core.capture_audit_log_event_key() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  INSERT INTO core.audit_log_event_keys (id, tenant_id, seq, occurred_at, source_event_id)
  VALUES (NEW.id, NEW.tenant_id, NEW.seq, NEW.occurred_at, NEW.source_event_id);
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION core.capture_audit_log_event_key() FROM PUBLIC, wrongform_app;

CREATE TRIGGER audit_log_event_identity
AFTER INSERT ON core.audit_log
FOR EACH ROW EXECUTE FUNCTION core.capture_audit_log_event_key();

RESET ROLE;
