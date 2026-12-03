SET LOCAL ROLE wrongform_platform;

GRANT UPDATE (active_version, row_count) ON core.datasets TO wrongform_app;
GRANT INSERT ON core.dataset_versions, core.dataset_rows TO wrongform_app;
GRANT UPDATE (row_count) ON core.dataset_versions TO wrongform_app;

RESET ROLE;
