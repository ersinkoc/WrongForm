SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.submission_insights ADD COLUMN source_sha256 text;
ALTER TABLE core.submission_insights ADD CONSTRAINT submission_insights_source_sha256_check
  CHECK (source_sha256 IS NULL OR (source_file_id IS NOT NULL AND source_sha256 ~ '^[0-9a-f]{64}$'));

RESET ROLE;
