SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.workspace_grants ADD COLUMN scim_managed boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT workspace_grants_scim_user_check CHECK (NOT scim_managed OR (principal_type = 'user' AND NOT oidc_managed));

CREATE UNIQUE INDEX workspace_grants_scim_active_idx ON core.workspace_grants (tenant_id, principal_id, workspace_id)
  WHERE scim_managed AND revoked_at IS NULL;

RESET ROLE;
