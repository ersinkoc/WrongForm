SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.magic_login_tokens ADD COLUMN issued_at timestamptz;
ALTER TABLE core.magic_login_tokens ALTER COLUMN issued_at SET DEFAULT statement_timestamp();

RESET ROLE;
