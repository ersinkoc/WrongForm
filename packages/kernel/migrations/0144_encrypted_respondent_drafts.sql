SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.respondent_drafts
  ADD COLUMN encrypted_values bytea,
  ADD COLUMN key_version integer,
  ADD CONSTRAINT respondent_drafts_encryption_check CHECK (
    (encrypted_values IS NULL AND key_version IS NULL)
    OR (encrypted_values IS NOT NULL AND key_version IS NOT NULL AND key_version > 0 AND "values" = '{}'::jsonb)
  ) NOT VALID;

GRANT UPDATE (encrypted_values, key_version) ON core.respondent_drafts TO wrongform_app;

RESET ROLE;
