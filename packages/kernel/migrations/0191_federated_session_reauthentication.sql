SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.sessions ADD COLUMN federated_verified_at timestamptz;
ALTER TABLE core.oidc_login_states ADD COLUMN reauthentication jsonb;
ALTER TABLE core.saml_login_states ADD COLUMN reauthentication jsonb;

RESET ROLE;
