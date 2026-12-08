SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.oidc_login_states (
  state_hash text PRIMARY KEY CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  provider_id text NOT NULL CHECK (provider_id ~ '^oid_[0-9A-HJKMNP-TV-Z]{26}$'),
  provider_revision bigint NOT NULL CHECK (provider_revision > 0),
  browser_hash text NOT NULL CHECK (browser_hash ~ '^[0-9a-f]{64}$'),
  nonce text NOT NULL CHECK (nonce ~ '^[A-Za-z0-9_-]{43}$'),
  verifier bytea NOT NULL CHECK (octet_length(verifier) > 0),
  key_version int NOT NULL CHECK (key_version > 0),
  return_to text NOT NULL CHECK (length(return_to) BETWEEN 1 AND 2048),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CONSTRAINT oidc_login_states_window_check CHECK (expires_at > created_at AND
    (consumed_at IS NULL OR (consumed_at >= created_at AND consumed_at < expires_at)))
);

ALTER TABLE core.oidc_login_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.oidc_login_states FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.oidc_login_states
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.oidc_login_states TO wrongform_app;
GRANT UPDATE (consumed_at) ON core.oidc_login_states TO wrongform_app;

RESET ROLE;
