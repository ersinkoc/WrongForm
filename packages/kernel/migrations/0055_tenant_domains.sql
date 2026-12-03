SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.tenant_domains (
  id text PRIMARY KEY CHECK (id ~ '^dom_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL REFERENCES core.tenants(id),
  hostname text NOT NULL CHECK (char_length(hostname) <= 253 AND hostname ~ '^[a-z0-9-]+([.][a-z0-9-]+)+$'),
  verification_token_hash text NOT NULL CHECK (verification_token_hash ~ '^[0-9a-f]{64}$'),
  verified_at timestamptz,
  tls_status text NOT NULL DEFAULT 'pending' CHECK (tls_status IN ('pending', 'issued', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  revision bigint NOT NULL DEFAULT 1 CHECK (revision BETWEEN 1 AND 9007199254740991)
);

CREATE UNIQUE INDEX tenant_domains_active_hostname_idx ON core.tenant_domains (hostname) WHERE archived_at IS NULL;
CREATE INDEX tenant_domains_tenant_idx ON core.tenant_domains (tenant_id, id);

ALTER TABLE core.tenant_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.tenant_domains FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.tenant_domains
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT ON core.tenant_domains TO wrongform_app;
GRANT INSERT (id, tenant_id, hostname, verification_token_hash) ON core.tenant_domains TO wrongform_app;
GRANT UPDATE (verification_token_hash, verified_at, tls_status, updated_at, archived_at, revision) ON core.tenant_domains TO wrongform_app;

RESET ROLE;
