SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.saml_providers ADD COLUMN portal_login_enabled boolean NOT NULL DEFAULT false;
GRANT UPDATE (portal_login_enabled) ON core.saml_providers TO wrongform_app;

CREATE TABLE core.saml_portal_approvals (
  tenant_id text NOT NULL,
  provider_id text NOT NULL,
  provider_revision bigint NOT NULL CHECK (provider_revision > 0),
  assertion_hash text NOT NULL CHECK (assertion_hash ~ '^[0-9a-f]{64}$'),
  approval_hash text NOT NULL CHECK (approval_hash ~ '^[0-9a-f]{64}$'),
  browser_hash text NOT NULL CHECK (browser_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  PRIMARY KEY (tenant_id, provider_id, assertion_hash),
  UNIQUE (tenant_id, approval_hash),
  CONSTRAINT saml_portal_provider_fkey FOREIGN KEY (tenant_id, provider_id) REFERENCES core.saml_providers (tenant_id, id),
  CONSTRAINT saml_portal_approval_window CHECK (
    expires_at > created_at AND expires_at <= created_at + INTERVAL '5 minutes'
      AND (consumed_at IS NULL OR (consumed_at >= created_at AND consumed_at < expires_at))
  )
);

ALTER TABLE core.saml_portal_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.saml_portal_approvals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.saml_portal_approvals
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.saml_portal_approvals TO wrongform_app;
GRANT UPDATE (consumed_at) ON core.saml_portal_approvals TO wrongform_app;

RESET ROLE;
