SET LOCAL ROLE wrongform_platform;

GRANT SELECT, INSERT ON core.form_versions TO wrongform_app;

RESET ROLE;
