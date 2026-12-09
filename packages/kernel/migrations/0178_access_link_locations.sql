SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.access_link_locations (
  route_digest text PRIMARY KEY CHECK (route_digest ~ '^[0-9a-f]{64}$'),
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  link_id text NOT NULL CHECK (link_id ~ '^lnk_[0-9A-HJKMNP-TV-Z]{26}$')
);
CREATE INDEX access_link_locations_tenant_idx ON core.access_link_locations (tenant_id, link_id);
ALTER TABLE core.access_link_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.access_link_locations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.access_link_locations
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
GRANT SELECT, INSERT ON core.access_link_locations TO wrongform_app;

RESET ROLE;
