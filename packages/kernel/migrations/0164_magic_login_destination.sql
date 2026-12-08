SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.magic_login_tokens
  ADD COLUMN platform_destination boolean NOT NULL DEFAULT false;

RESET ROLE;
