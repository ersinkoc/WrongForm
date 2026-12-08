SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.scim_role_mappings (
  tenant_id text PRIMARY KEY REFERENCES core.tenants (id),
  rules jsonb NOT NULL CHECK (jsonb_typeof(rules) = 'array'),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

ALTER TABLE core.scim_role_mappings ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.scim_role_mappings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.scim_role_mappings
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.scim_role_mappings TO wrongform_app;
GRANT UPDATE (rules, revision, updated_at) ON core.scim_role_mappings TO wrongform_app;

RESET ROLE;
