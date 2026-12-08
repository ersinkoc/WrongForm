SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.saml_providers (
  id text PRIMARY KEY CHECK (id ~ '^sam_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  idp_entity_id text NOT NULL CHECK (length(idp_entity_id) BETWEEN 1 AND 1024),
  entry_point text NOT NULL CHECK (entry_point LIKE 'https://%'),
  certificates text[] NOT NULL CHECK (cardinality(certificates) BETWEEN 1 AND 5 AND array_position(certificates, NULL) IS NULL),
  email_attribute text NOT NULL CHECK (length(email_attribute) BETWEEN 1 AND 1024),
  name_attribute text CHECK (length(name_attribute) BETWEEN 1 AND 1024),
  claim_mapping jsonb NOT NULL CHECK (jsonb_typeof(claim_mapping) = 'object'),
  enabled boolean NOT NULL DEFAULT false,
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT saml_providers_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT saml_providers_entity_key UNIQUE (tenant_id, idp_entity_id)
);

CREATE TABLE core.saml_login_states (
  state_hash text PRIMARY KEY CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  provider_id text NOT NULL,
  provider_revision bigint NOT NULL CHECK (provider_revision > 0),
  browser_hash text NOT NULL CHECK (browser_hash ~ '^[0-9a-f]{64}$'),
  request_id text NOT NULL CHECK (request_id ~ '^_wf_[A-Za-z0-9_-]{32}$'),
  return_to text NOT NULL CHECK (length(return_to) BETWEEN 1 AND 2048),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CONSTRAINT saml_login_states_provider_fkey FOREIGN KEY (tenant_id, provider_id) REFERENCES core.saml_providers (tenant_id, id),
  CONSTRAINT saml_login_states_window_check CHECK (expires_at > created_at AND
    (consumed_at IS NULL OR (consumed_at >= created_at AND consumed_at < expires_at)))
);

ALTER TABLE core.saml_providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.saml_providers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.saml_providers
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE core.saml_login_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.saml_login_states FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.saml_login_states
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.saml_providers, core.saml_login_states TO wrongform_app;
GRANT UPDATE (name, idp_entity_id, entry_point, certificates, email_attribute, name_attribute, claim_mapping, enabled, revision, updated_at) ON core.saml_providers TO wrongform_app;
GRANT UPDATE (consumed_at) ON core.saml_login_states TO wrongform_app;

RESET ROLE;
