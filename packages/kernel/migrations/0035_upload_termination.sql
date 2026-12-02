SET LOCAL ROLE wrongform_platform;
GRANT UPDATE (status) ON core.files TO wrongform_app;
RESET ROLE;
