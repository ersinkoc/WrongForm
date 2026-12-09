SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.respondent_session_locations (
  session_id text PRIMARY KEY CHECK (session_id ~ '^rs_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL REFERENCES core.tenants (id)
);
CREATE INDEX respondent_session_locations_tenant_idx ON core.respondent_session_locations (tenant_id);
ALTER TABLE core.respondent_session_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.respondent_session_locations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.respondent_session_locations
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
GRANT SELECT, INSERT ON core.respondent_session_locations TO wrongform_app;

RESET ROLE;
