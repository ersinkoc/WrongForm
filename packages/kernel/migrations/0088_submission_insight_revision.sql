SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.submission_insights ADD COLUMN response_revision bigint CHECK (response_revision > 0);

RESET ROLE;
