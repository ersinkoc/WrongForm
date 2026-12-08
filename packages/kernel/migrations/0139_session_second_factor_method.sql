SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.sessions ADD COLUMN mfa_method text;

ALTER TABLE core.sessions ADD CONSTRAINT sessions_mfa_method_check CHECK (mfa_method IS NULL OR (mfa_verified_at IS NOT NULL AND mfa_method IN ('totp','passkey','recovery-code')));

RESET ROLE;
