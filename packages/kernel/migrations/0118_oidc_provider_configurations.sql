SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.oidc_providers (
  id text PRIMARY KEY CHECK (id ~ '^oid_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL REFERENCES core.tenants(id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  issuer text NOT NULL CHECK (issuer LIKE 'https://%'),
  client_id text NOT NULL CHECK (length(client_id) BETWEEN 1 AND 512),
  scopes text[] NOT NULL,
  trusted_origins text[] NOT NULL,
  claim_mapping jsonb NOT NULL CHECK (jsonb_typeof(claim_mapping) = 'object'),
  enabled boolean NOT NULL DEFAULT false,
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT oidc_providers_client_key UNIQUE (tenant_id, issuer, client_id)
);

CREATE INDEX oidc_providers_tenant_idx ON core.oidc_providers (tenant_id, id);

ALTER TABLE core.oidc_providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.oidc_providers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.oidc_providers
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.oidc_providers TO wrongform_app;
GRANT UPDATE (name, issuer, client_id, scopes, trusted_origins, claim_mapping, enabled, revision, updated_at) ON core.oidc_providers TO wrongform_app;

RESET ROLE;
