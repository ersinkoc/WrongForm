SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.scim_users (
  id text PRIMARY KEY CHECK (id ~ '^scu_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  user_name core.citext NOT NULL CHECK (length(user_name::text) BETWEEN 3 AND 254 AND user_name::text = lower(user_name::text)),
  external_id text CHECK (external_id IS NULL OR length(external_id) BETWEEN 1 AND 255),
  display_name text CHECK (display_name IS NULL OR length(display_name) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (updated_at >= created_at),
  deleted_at timestamptz CHECK (deleted_at IS NULL OR deleted_at >= created_at),
  CONSTRAINT scim_users_membership_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES core.memberships (tenant_id, user_id),
  CONSTRAINT scim_users_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT scim_users_tenant_user_key UNIQUE (tenant_id, user_id),
  CONSTRAINT scim_users_tenant_name_key UNIQUE (tenant_id, user_name),
  CONSTRAINT scim_users_tenant_external_key UNIQUE (tenant_id, external_id)
);

ALTER TABLE core.scim_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.scim_users FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.scim_users
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.scim_users TO wrongform_app;
GRANT UPDATE (external_id, display_name, updated_at, deleted_at) ON core.scim_users TO wrongform_app;

RESET ROLE;
