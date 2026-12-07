SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.submission_insights ADD COLUMN source_file_id text CHECK (source_file_id IS NULL OR kind = 'extract');

RESET ROLE;
