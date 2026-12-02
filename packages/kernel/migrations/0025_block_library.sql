SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.blocks ADD COLUMN archived_at timestamptz;
CREATE INDEX blocks_active_tenant_idx ON core.blocks (tenant_id, id) WHERE archived_at IS NULL;
GRANT INSERT ON core.blocks, core.block_versions TO wrongform_app;
GRANT UPDATE (name, description, current_version, archived_at) ON core.blocks TO wrongform_app;

RESET ROLE;
