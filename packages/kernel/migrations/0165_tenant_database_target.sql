SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.tenants
  ADD COLUMN db_target text NOT NULL DEFAULT 'shared',
  ADD CONSTRAINT tenants_db_target_format CHECK (
    db_target = 'shared' OR db_target ~ '^dedicated:[a-z][a-z0-9-]{0,62}$'
  ) NOT VALID;

CREATE UNIQUE INDEX tenants_dedicated_db_target_key ON core.tenants (db_target)
  WHERE db_target <> 'shared';

CREATE FUNCTION core.protect_tenant_db_target() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF current_user = 'wrongform_app' THEN
    RAISE EXCEPTION 'The tenant database target requires a platform operation' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION core.protect_tenant_db_target() FROM PUBLIC;

CREATE TRIGGER tenants_db_target_guard
  BEFORE UPDATE OF db_target ON core.tenants
  FOR EACH ROW WHEN (OLD.db_target IS DISTINCT FROM NEW.db_target)
  EXECUTE FUNCTION core.protect_tenant_db_target();

RESET ROLE;
