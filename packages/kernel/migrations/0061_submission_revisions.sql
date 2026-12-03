SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.submissions ADD COLUMN revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0);
CREATE TRIGGER submissions_revision BEFORE UPDATE ON core.submissions
  FOR EACH ROW EXECUTE FUNCTION core.bump_resource_revision();

RESET ROLE;
