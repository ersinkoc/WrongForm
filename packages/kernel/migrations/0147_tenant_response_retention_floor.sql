SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.tenants ADD COLUMN response_retention_min_days bigint;
ALTER TABLE core.tenants ADD CONSTRAINT tenants_response_retention_min_days_check
  CHECK (response_retention_min_days BETWEEN 1 AND 9007199254740991) NOT VALID;

RESET ROLE;
