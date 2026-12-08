SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.workspace_grants ADD COLUMN oidc_managed boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT workspace_grants_oidc_user_check CHECK (NOT oidc_managed OR principal_type = 'user');

CREATE UNIQUE INDEX workspace_grants_oidc_active_idx ON core.workspace_grants (tenant_id, principal_id, workspace_id)
  WHERE oidc_managed AND revoked_at IS NULL;

RESET ROLE;
