SET LOCAL ROLE wrongform_platform;

CREATE INDEX workspace_grants_tenant_principal_idx ON core.workspace_grants (tenant_id, principal_type, principal_id);

RESET ROLE;
