SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.submission_event_keys (
  id text PRIMARY KEY CHECK (id ~ '^evt_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL,
  created_at timestamptz NOT NULL,
  UNIQUE (tenant_id, id, created_at)
);

ALTER TABLE core.submission_event_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.submission_event_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.submission_event_keys
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
REVOKE ALL ON core.submission_event_keys FROM PUBLIC, wrongform_app;

CREATE FUNCTION core.sync_submission_event_key() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (OLD.id, OLD.tenant_id, OLD.created_at) IS NOT DISTINCT FROM (NEW.id, NEW.tenant_id, NEW.created_at) THEN
    RETURN NULL;
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    DELETE FROM core.submission_event_keys WHERE tenant_id = OLD.tenant_id AND id = OLD.id AND created_at = OLD.created_at;
  END IF;
  IF TG_OP IN ('UPDATE', 'INSERT') THEN
    INSERT INTO core.submission_event_keys (id, tenant_id, created_at) VALUES (NEW.id, NEW.tenant_id, NEW.created_at);
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION core.sync_submission_event_key() FROM PUBLIC, wrongform_app;
CREATE TRIGGER submission_event_identity
AFTER INSERT OR UPDATE OF id, tenant_id, created_at OR DELETE ON core.submission_events
FOR EACH ROW EXECUTE FUNCTION core.sync_submission_event_key();

RESET ROLE;
