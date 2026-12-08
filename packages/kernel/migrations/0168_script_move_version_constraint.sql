SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.tenant_scripts
  ALTER CONSTRAINT tenant_scripts_active_version_fkey DEFERRABLE INITIALLY IMMEDIATE;

RESET ROLE;
