SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.dedicated_database_owner (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  tenant_id text NOT NULL CHECK (tenant_id ~ '^tnt_[0-9A-HJKMNP-TV-Z]{26}$'),
  target_ref text NOT NULL CHECK (target_ref ~ '^[a-z][a-z0-9-]{0,62}$'),
  reserved_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE core.dedicated_database_owner ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.dedicated_database_owner FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.dedicated_database_owner
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

RESET ROLE;
