SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.encryption_keys (
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  version int NOT NULL CHECK (version > 0),
  wrapped_dek bytea NOT NULL CHECK (octet_length(wrapped_dek) > 0),
  kek_ref text NOT NULL CHECK (kek_ref <> ''),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  retired_at timestamptz CHECK (retired_at IS NULL OR retired_at >= created_at),
  PRIMARY KEY (tenant_id, version)
);

CREATE UNIQUE INDEX encryption_keys_active_idx ON core.encryption_keys (tenant_id) WHERE retired_at IS NULL;

ALTER TABLE core.encryption_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.encryption_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.encryption_keys
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT, UPDATE (retired_at) ON core.encryption_keys TO wrongform_app;

RESET ROLE;
