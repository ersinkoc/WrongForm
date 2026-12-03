SET LOCAL ROLE wrongform_platform;

GRANT UPDATE (deleted_at) ON core.submissions TO wrongform_app;
GRANT DELETE ON core.saved_views TO wrongform_app;

RESET ROLE;
