SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.tenant_session_activity (
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  session_id text NOT NULL REFERENCES core.sessions (id),
  last_active_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, session_id)
);

ALTER TABLE core.tenant_session_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.tenant_session_activity FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.tenant_session_activity
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

RESET ROLE;
