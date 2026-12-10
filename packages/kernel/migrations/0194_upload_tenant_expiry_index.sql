SET LOCAL ROLE wrongform_platform;

CREATE INDEX uploads_tenant_expiry_idx ON core.uploads (tenant_id, expires_at);

RESET ROLE;
