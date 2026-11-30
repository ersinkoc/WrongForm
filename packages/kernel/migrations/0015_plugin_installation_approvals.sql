SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.plugin_installations ADD COLUMN package_name text;
ALTER TABLE core.plugin_installations ADD COLUMN approved_permissions text[] NOT NULL DEFAULT '{}';
ALTER TABLE core.plugin_installations ADD COLUMN candidate_digest text;
ALTER TABLE core.plugin_installations ADD COLUMN permission_approval_digest text;

RESET ROLE;
