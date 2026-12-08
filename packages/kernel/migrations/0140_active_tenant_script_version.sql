SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.tenant_scripts ADD COLUMN active_version int;

ALTER TABLE core.tenant_scripts
  ADD CONSTRAINT tenant_scripts_active_version_status CHECK ((status = 'active') = (active_version IS NOT NULL)),
  ADD CONSTRAINT tenant_scripts_active_version_fkey FOREIGN KEY (tenant_id, id, active_version)
    REFERENCES core.tenant_script_versions (tenant_id, script_id, version);

GRANT UPDATE (active_version) ON core.tenant_scripts TO wrongform_app;

RESET ROLE;
