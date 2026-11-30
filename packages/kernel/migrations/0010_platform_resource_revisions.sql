SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.plans ADD COLUMN revision bigint NOT NULL DEFAULT 1;
ALTER TABLE core.tenants ADD COLUMN revision bigint NOT NULL DEFAULT 1;

CREATE FUNCTION core.bump_platform_resource_revision() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  NEW.revision := OLD.revision + 1;
  RETURN NEW;
END;
$$;

CREATE TRIGGER plans_revision BEFORE UPDATE ON core.plans
  FOR EACH ROW EXECUTE FUNCTION core.bump_platform_resource_revision();
CREATE TRIGGER tenants_revision BEFORE UPDATE ON core.tenants
  FOR EACH ROW EXECUTE FUNCTION core.bump_platform_resource_revision();

RESET ROLE;
