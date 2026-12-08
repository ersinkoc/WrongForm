SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.outbox_event_keys (
  id text PRIMARY KEY,
  tenant_id text,
  occurred_at timestamptz NOT NULL
);

ALTER TABLE core.outbox_event_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.outbox_event_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.outbox_event_keys
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
REVOKE ALL ON core.outbox_event_keys FROM PUBLIC, wrongform_app;

CREATE FUNCTION core.sync_outbox_event_key() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (OLD.id, OLD.tenant_id, OLD.occurred_at) IS NOT DISTINCT FROM (NEW.id, NEW.tenant_id, NEW.occurred_at) THEN
    RETURN NULL;
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    DELETE FROM core.outbox_event_keys
      WHERE id = OLD.id AND tenant_id IS NOT DISTINCT FROM OLD.tenant_id AND occurred_at = OLD.occurred_at;
  END IF;
  IF TG_OP IN ('UPDATE', 'INSERT') THEN
    INSERT INTO core.outbox_event_keys (id, tenant_id, occurred_at) VALUES (NEW.id, NEW.tenant_id, NEW.occurred_at);
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION core.sync_outbox_event_key() FROM PUBLIC, wrongform_app;
CREATE TRIGGER outbox_event_identity
AFTER INSERT OR UPDATE OF id, tenant_id, occurred_at OR DELETE ON core.outbox
FOR EACH ROW EXECUTE FUNCTION core.sync_outbox_event_key();

RESET ROLE;
