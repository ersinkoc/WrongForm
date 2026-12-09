SET LOCAL ROLE wrongform_platform;

CREATE FUNCTION core.has_dedicated_file_key(file_tenant text, file_version int) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT file_tenant = NULLIF(current_setting('app.tenant_id', true), '') AND EXISTS (
    SELECT 1 FROM core.dedicated_database_owner owner
    JOIN core.tenants tenant ON tenant.id = owner.tenant_id
    JOIN core.file_key_references reference ON reference.tenant_id = tenant.id
    WHERE owner.tenant_id = file_tenant AND tenant.status = 'active' AND reference.version = file_version
  );
$$;
REVOKE ALL ON FUNCTION core.has_dedicated_file_key(text, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.has_dedicated_file_key(text, int) TO wrongform_app;

CREATE OR REPLACE FUNCTION core.check_file_data_key() RETURNS trigger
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
  IF FOUND THEN RETURN NEW; END IF;
  IF current_user = 'wrongform_app' AND core.has_dedicated_file_key(NEW.tenant_id, NEW.content_key_version) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'File encryption key does not exist in this organization'
    USING ERRCODE = '23503', CONSTRAINT = 'files_content_key_fkey';
END;
$$;

RESET ROLE;
