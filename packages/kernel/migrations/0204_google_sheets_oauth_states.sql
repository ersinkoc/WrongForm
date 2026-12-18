SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.google_sheets_oauth_states (
  tenant_id text PRIMARY KEY REFERENCES core.tenants (id),
  actor_id text NOT NULL,
  state_hash text NOT NULL CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  browser_hash text NOT NULL CHECK (browser_hash ~ '^[0-9a-f]{64}$'),
  configuration_binding text NOT NULL CHECK (configuration_binding ~ '^[0-9a-f]{64}$'),
  spreadsheet_id text NOT NULL CHECK (spreadsheet_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  verifier bytea NOT NULL CHECK (octet_length(verifier) > 0),
  key_version int NOT NULL CHECK (key_version > 0),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz CHECK (consumed_at < expires_at)
);

ALTER TABLE core.google_sheets_oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.google_sheets_oauth_states FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.google_sheets_oauth_states
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.google_sheets_oauth_states TO wrongform_app;
GRANT UPDATE (actor_id, state_hash, browser_hash, configuration_binding, spreadsheet_id, verifier,
  key_version, expires_at, consumed_at) ON core.google_sheets_oauth_states TO wrongform_app;

RESET ROLE;
