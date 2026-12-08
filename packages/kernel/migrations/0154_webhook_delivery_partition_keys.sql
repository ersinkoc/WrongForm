SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.webhook_delivery_keys (
  id text PRIMARY KEY CHECK (id ~ '^dlv_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL,
  webhook_id text NOT NULL,
  event_id text NOT NULL CHECK (event_id ~ '^evt_[0-9A-HJKMNP-TV-Z]{26}$'),
  created_at timestamptz NOT NULL,
  replay_of text,
  UNIQUE (tenant_id, id)
);

CREATE UNIQUE INDEX webhook_delivery_keys_initial_event_idx
  ON core.webhook_delivery_keys (tenant_id, webhook_id, event_id) WHERE replay_of IS NULL;

ALTER TABLE core.webhook_delivery_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.webhook_delivery_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.webhook_delivery_keys
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
REVOKE ALL ON core.webhook_delivery_keys FROM PUBLIC, wrongform_app;

CREATE FUNCTION core.sync_webhook_delivery_key() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM core.webhook_delivery_keys WHERE id = OLD.id AND tenant_id = OLD.tenant_id;
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.id, OLD.tenant_id, OLD.webhook_id, OLD.event_id, OLD.created_at, OLD.replay_of)
      IS NOT DISTINCT FROM (NEW.id, NEW.tenant_id, NEW.webhook_id, NEW.event_id, NEW.created_at, NEW.replay_of) THEN
      RETURN NULL;
    END IF;
    UPDATE core.webhook_delivery_keys SET id = NEW.id, tenant_id = NEW.tenant_id, webhook_id = NEW.webhook_id,
      event_id = NEW.event_id, created_at = NEW.created_at, replay_of = NEW.replay_of
    WHERE id = OLD.id AND tenant_id = OLD.tenant_id;
    IF FOUND THEN
      RETURN NULL;
    END IF;
  END IF;
  INSERT INTO core.webhook_delivery_keys (id, tenant_id, webhook_id, event_id, created_at, replay_of)
  VALUES (NEW.id, NEW.tenant_id, NEW.webhook_id, NEW.event_id, NEW.created_at, NEW.replay_of);
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION core.sync_webhook_delivery_key() FROM PUBLIC, wrongform_app;

CREATE TRIGGER webhook_delivery_identity
AFTER INSERT OR UPDATE OF id, tenant_id, webhook_id, event_id, created_at, replay_of OR DELETE ON core.webhook_deliveries
FOR EACH ROW EXECUTE FUNCTION core.sync_webhook_delivery_key();

RESET ROLE;
