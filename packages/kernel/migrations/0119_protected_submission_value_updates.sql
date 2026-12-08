SET LOCAL ROLE wrongform_platform;

GRANT UPDATE (encrypted_values, key_version) ON core.submissions TO wrongform_app;

RESET ROLE;
