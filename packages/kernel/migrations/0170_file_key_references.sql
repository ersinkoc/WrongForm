SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.file_key_references (
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  version int NOT NULL CHECK (version > 0),
  PRIMARY KEY (tenant_id, version)
);

ALTER TABLE core.file_key_references ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.file_key_references FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.file_key_references
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
GRANT SELECT ON core.file_key_references TO wrongform_app;

CREATE FUNCTION core.sync_file_key_reference() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.tenant_id, OLD.version) IS NOT DISTINCT FROM (NEW.tenant_id, NEW.version) THEN RETURN NULL; END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    DELETE FROM core.file_key_references WHERE tenant_id = OLD.tenant_id AND version = OLD.version;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    INSERT INTO core.file_key_references (tenant_id, version) VALUES (NEW.tenant_id, NEW.version) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION core.sync_file_key_reference() FROM PUBLIC;

CREATE TRIGGER file_key_reference_sync
AFTER INSERT OR UPDATE OF tenant_id, version OR DELETE ON core.encryption_keys
FOR EACH ROW EXECUTE FUNCTION core.sync_file_key_reference();
INSERT INTO core.file_key_references (tenant_id, version)
SELECT tenant_id, version FROM core.encryption_keys ON CONFLICT DO NOTHING;

CREATE FUNCTION core.check_file_data_key() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.content_key_version IS NULL THEN RETURN NEW; END IF;
  IF current_user = 'wrongform_platform' AND current_setting('app.tenant_move_files', true) = 'on' THEN
    IF EXISTS (
      SELECT 1 FROM core.dedicated_database_owner owner
      JOIN core.tenants staging ON staging.id = owner.tenant_id
      WHERE owner.tenant_id = NEW.tenant_id AND staging.slug = 'wrongform-dedicated-staging'
        AND staging.plan_id = staging.slug AND staging.status = 'suspended' AND staging.db_target = 'shared'
    ) THEN
      RETURN NEW;
    END IF;
  END IF;
  PERFORM 1 FROM core.encryption_keys
  WHERE tenant_id = NEW.tenant_id AND version = NEW.content_key_version FOR KEY SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'File encryption key does not exist in this organization'
      USING ERRCODE = '23503', CONSTRAINT = 'files_content_key_fkey';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION core.check_file_data_key() FROM PUBLIC;

CREATE TRIGGER files_check_data_key
BEFORE INSERT OR UPDATE OF tenant_id, content_key_version ON core.files
FOR EACH ROW EXECUTE FUNCTION core.check_file_data_key();

ALTER TABLE core.files ADD CONSTRAINT files_key_reference_fkey
  FOREIGN KEY (tenant_id, content_key_version) REFERENCES core.file_key_references (tenant_id, version) NOT VALID;
ALTER TABLE core.files VALIDATE CONSTRAINT files_key_reference_fkey;
ALTER TABLE core.files DROP CONSTRAINT files_content_key_fkey;
ALTER TABLE core.files RENAME CONSTRAINT files_key_reference_fkey TO files_content_key_fkey;

RESET ROLE;
