SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.tenants ADD COLUMN security_policy jsonb NOT NULL DEFAULT '{}';
ALTER TABLE core.tenants ADD CONSTRAINT tenants_security_policy_object_check CHECK (jsonb_typeof(security_policy) = 'object');

RESET ROLE;
