SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.submission_keys (
  id text PRIMARY KEY CHECK (id ~ '^sub_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL,
  form_id text NOT NULL,
  number bigint NOT NULL CHECK (number BETWEEN 1 AND 9007199254740991),
  created_at timestamptz NOT NULL,
  edit_token_hash text CHECK (edit_token_hash ~ '^[0-9a-f]{64}$'),
  tracking_token_hash text CHECK (tracking_token_hash ~ '^[0-9a-f]{64}$'),
  UNIQUE (tenant_id, id),
  UNIQUE (form_id, number),
  UNIQUE (edit_token_hash),
  UNIQUE (tracking_token_hash)
);

ALTER TABLE core.submission_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.submission_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.submission_keys
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
REVOKE ALL ON core.submission_keys FROM PUBLIC, wrongform_app;

CREATE FUNCTION core.sync_submission_key() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM core.submission_keys WHERE id = OLD.id AND tenant_id = OLD.tenant_id;
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.id, OLD.tenant_id, OLD.form_id, OLD.number, OLD.created_at, OLD.edit_token_hash, OLD.tracking_token_hash)
      IS NOT DISTINCT FROM (NEW.id, NEW.tenant_id, NEW.form_id, NEW.number, NEW.created_at, NEW.edit_token_hash, NEW.tracking_token_hash) THEN
      RETURN NULL;
    END IF;
    UPDATE core.submission_keys SET id = NEW.id, tenant_id = NEW.tenant_id, form_id = NEW.form_id, number = NEW.number,
      created_at = NEW.created_at, edit_token_hash = NEW.edit_token_hash, tracking_token_hash = NEW.tracking_token_hash
    WHERE id = OLD.id AND tenant_id = OLD.tenant_id;
    IF FOUND THEN
      RETURN NULL;
    END IF;
  END IF;
  INSERT INTO core.submission_keys (id, tenant_id, form_id, number, created_at, edit_token_hash, tracking_token_hash)
  VALUES (NEW.id, NEW.tenant_id, NEW.form_id, NEW.number, NEW.created_at, NEW.edit_token_hash, NEW.tracking_token_hash);
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION core.sync_submission_key() FROM PUBLIC, wrongform_app;

CREATE TRIGGER submission_identity
AFTER INSERT OR UPDATE OF id, tenant_id, form_id, number, created_at, edit_token_hash, tracking_token_hash OR DELETE ON core.submissions
FOR EACH ROW EXECUTE FUNCTION core.sync_submission_key();

RESET ROLE;
