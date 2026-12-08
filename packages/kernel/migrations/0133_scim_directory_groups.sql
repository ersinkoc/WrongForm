SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.scim_groups (
  id text PRIMARY KEY CHECK (id ~ '^scg_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  display_name core.citext NOT NULL CHECK (length(display_name::text) BETWEEN 1 AND 200),
  external_id text CHECK (external_id IS NULL OR length(external_id) BETWEEN 1 AND 255),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (updated_at >= created_at),
  deleted_at timestamptz CHECK (deleted_at IS NULL OR deleted_at >= created_at),
  CONSTRAINT scim_groups_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT scim_groups_tenant_name_key UNIQUE (tenant_id, display_name),
  CONSTRAINT scim_groups_tenant_external_key UNIQUE (tenant_id, external_id)
);

CREATE TABLE core.scim_group_members (
  tenant_id text NOT NULL,
  group_id text NOT NULL,
  directory_user_id text NOT NULL,
  added_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  removed_at timestamptz CHECK (removed_at IS NULL OR removed_at >= added_at),
  PRIMARY KEY (tenant_id, group_id, directory_user_id),
  CONSTRAINT scim_group_members_group_fkey FOREIGN KEY (tenant_id, group_id) REFERENCES core.scim_groups (tenant_id, id),
  CONSTRAINT scim_group_members_user_fkey FOREIGN KEY (tenant_id, directory_user_id) REFERENCES core.scim_users (tenant_id, id)
);
CREATE INDEX scim_group_members_user_idx ON core.scim_group_members (tenant_id, directory_user_id, group_id) WHERE removed_at IS NULL;

ALTER TABLE core.scim_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.scim_groups FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.scim_groups
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
ALTER TABLE core.scim_group_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.scim_group_members FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.scim_group_members
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.scim_groups, core.scim_group_members TO wrongform_app;
GRANT UPDATE (display_name, external_id, updated_at, deleted_at) ON core.scim_groups TO wrongform_app;
GRANT UPDATE (removed_at) ON core.scim_group_members TO wrongform_app;

RESET ROLE;
