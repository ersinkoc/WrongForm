SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.submissions ADD COLUMN content_revision bigint NOT NULL DEFAULT 1 CHECK (content_revision > 0);
ALTER TABLE core.submission_insights ADD COLUMN content_revision bigint CHECK (content_revision > 0);

UPDATE core.submission_insights i SET content_revision = s.content_revision
FROM core.submissions s WHERE s.tenant_id = i.tenant_id AND s.id = i.submission_id
  AND s.revision = i.response_revision AND s.anonymized_at IS NULL;

CREATE FUNCTION core.bump_submission_content_revision()
RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $content$
BEGIN
  NEW.content_revision = OLD.content_revision;
  IF NEW."values" IS DISTINCT FROM OLD."values"
    OR NEW.encrypted_values IS DISTINCT FROM OLD.encrypted_values
    OR NEW.form_version_id IS DISTINCT FROM OLD.form_version_id
  THEN
    NEW.content_revision = OLD.content_revision + 1;
  END IF;
  RETURN NEW;
END
$content$;
REVOKE ALL ON FUNCTION core.bump_submission_content_revision() FROM PUBLIC;
CREATE TRIGGER submissions_content_revision BEFORE UPDATE ON core.submissions
  FOR EACH ROW EXECUTE FUNCTION core.bump_submission_content_revision();

RESET ROLE;
