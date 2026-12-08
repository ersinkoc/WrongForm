SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.notifications (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES core.tenants(id),
  user_id text NOT NULL REFERENCES core.users(id),
  kind text NOT NULL CHECK (kind IN ('task_assigned', 'task_reminded', 'task_reassigned')),
  source_event_id text NOT NULL,
  data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (tenant_id, user_id, source_event_id)
);

CREATE INDEX notifications_inbox_idx ON core.notifications (tenant_id, user_id, created_at DESC, id DESC);

ALTER TABLE core.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.notifications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.notifications
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.notifications TO wrongform_app;
GRANT UPDATE (read_at) ON core.notifications TO wrongform_app;

RESET ROLE;
