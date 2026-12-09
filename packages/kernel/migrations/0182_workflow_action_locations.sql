SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.workflow_action_locations (
  route_digest text PRIMARY KEY CHECK (route_digest ~ '^[0-9a-f]{64}$'),
  tenant_id text NOT NULL REFERENCES core.tenants (id)
);
CREATE INDEX workflow_action_locations_tenant_idx ON core.workflow_action_locations (tenant_id);
ALTER TABLE core.workflow_action_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.workflow_action_locations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.workflow_action_locations
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
GRANT SELECT, INSERT ON core.workflow_action_locations TO wrongform_app;

RESET ROLE;
