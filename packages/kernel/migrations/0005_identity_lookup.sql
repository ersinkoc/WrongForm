SET LOCAL ROLE wrongform_platform;

CREATE INDEX auth_identities_user_provider_idx ON core.auth_identities (user_id, provider);

RESET ROLE;
