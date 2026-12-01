SET LOCAL ROLE wrongform_platform;

GRANT SELECT ON core.blocks, core.block_versions TO wrongform_app;

RESET ROLE;
