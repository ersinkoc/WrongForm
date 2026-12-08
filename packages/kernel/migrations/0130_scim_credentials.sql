SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.scim_credentials (
  id text PRIMARY KEY CHECK (id ~ '^sct_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  prefix text NOT NULL CHECK (prefix ~ '^wf_scim_[A-Za-z0-9_-]{6}$'),
  token_hash text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_by text NOT NULL CHECK (created_by ~ '^usr_[0-9A-HJKMNP-TV-Z]{26}$'),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz CHECK (expires_at IS NULL OR expires_at > created_at),
  last_used_at timestamptz CHECK (last_used_at IS NULL OR last_used_at >= created_at),
  revoked_at timestamptz CHECK (revoked_at IS NULL OR revoked_at >= created_at),
  CONSTRAINT scim_credentials_tenant_hash_key UNIQUE (tenant_id, token_hash)
);
CREATE INDEX scim_credentials_tenant_idx ON core.scim_credentials (tenant_id, id);

ALTER TABLE core.scim_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.scim_credentials FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.scim_credentials
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.scim_credentials TO wrongform_app;
GRANT UPDATE (last_used_at, revoked_at) ON core.scim_credentials TO wrongform_app;

RESET ROLE;
