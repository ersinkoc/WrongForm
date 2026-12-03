SET LOCAL ROLE wrongform_platform;

GRANT UPDATE (logo_file_id) ON core.themes TO wrongform_app;

RESET ROLE;
