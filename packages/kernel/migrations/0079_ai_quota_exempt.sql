SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.ai_usage ADD COLUMN uses_tenant_key boolean NOT NULL DEFAULT false;
ALTER TABLE core.ai_usage ADD COLUMN quota_exempt boolean NOT NULL DEFAULT false;
ALTER TABLE core.ai_usage ADD CONSTRAINT ai_usage_quota_key_check CHECK (NOT quota_exempt OR uses_tenant_key);

RESET ROLE;
