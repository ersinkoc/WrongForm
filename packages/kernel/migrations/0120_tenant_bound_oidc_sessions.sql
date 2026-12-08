SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.sessions ADD COLUMN oidc_provider_id text REFERENCES core.oidc_providers(id);
ALTER TABLE core.sessions ADD COLUMN oidc_provider_revision bigint;

ALTER TABLE core.sessions
  DROP CONSTRAINT sessions_primary_method_check,
  ADD CONSTRAINT sessions_primary_method_check CHECK (primary_method IN ('password','magic-link','passkey','oidc')),
  ADD CONSTRAINT sessions_oidc_scope_check CHECK (
    (primary_method IS NOT DISTINCT FROM 'oidc' AND active_tenant_id IS NOT NULL AND oidc_provider_id IS NOT NULL
      AND oidc_provider_revision IS NOT NULL AND oidc_provider_revision > 0)
    OR (primary_method IS DISTINCT FROM 'oidc' AND oidc_provider_id IS NULL AND oidc_provider_revision IS NULL)
  );

RESET ROLE;
