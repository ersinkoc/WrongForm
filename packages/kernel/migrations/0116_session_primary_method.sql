SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.sessions ADD COLUMN primary_method text CHECK (primary_method IN ('password','magic-link','passkey'));

RESET ROLE;
