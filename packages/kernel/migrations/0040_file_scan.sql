SET LOCAL ROLE wrongform_platform;

GRANT UPDATE (scan) ON core.files TO wrongform_app;

RESET ROLE;
