SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.sessions ADD COLUMN saml_provider_id text;
ALTER TABLE core.sessions ADD COLUMN saml_provider_revision bigint;

ALTER TABLE core.sessions
  DROP CONSTRAINT sessions_primary_method_check,
  ADD CONSTRAINT sessions_primary_method_check CHECK (primary_method IN ('password','magic-link','passkey','oidc','saml')),
  ADD CONSTRAINT sessions_saml_provider_fkey FOREIGN KEY (active_tenant_id, saml_provider_id) REFERENCES core.saml_providers (tenant_id, id),
  ADD CONSTRAINT sessions_saml_scope_check CHECK (
    (primary_method IS NOT DISTINCT FROM 'saml' AND active_tenant_id IS NOT NULL AND saml_provider_id IS NOT NULL
      AND saml_provider_revision IS NOT NULL AND saml_provider_revision > 0)
    OR (primary_method IS DISTINCT FROM 'saml' AND saml_provider_id IS NULL AND saml_provider_revision IS NULL)
  );

RESET ROLE;
