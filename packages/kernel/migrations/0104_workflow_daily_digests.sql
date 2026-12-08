SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.workflow_email_digests (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES core.tenants(id),
  user_id text NOT NULL REFERENCES core.users(id),
  due_at timestamptz NOT NULL,
  requested_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, user_id, due_at)
);
CREATE INDEX workflow_email_digests_due_idx ON core.workflow_email_digests (due_at, id) WHERE requested_at IS NULL;

CREATE TABLE core.workflow_email_digest_items (
  source_event_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  digest_id text NOT NULL,
  notice text NOT NULL CHECK (notice IN ('task_assigned', 'task_reminded', 'task_reassigned', 'task_escalated', 'run_failed')),
  subject_id text NOT NULL,
  FOREIGN KEY (tenant_id, digest_id) REFERENCES core.workflow_email_digests (tenant_id, id)
);
CREATE INDEX workflow_email_digest_items_digest_idx ON core.workflow_email_digest_items (tenant_id, digest_id);

ALTER TABLE core.workflow_email_digests ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.workflow_email_digests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.workflow_email_digests
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE core.workflow_email_digest_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.workflow_email_digest_items FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.workflow_email_digest_items
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.workflow_email_digests, core.workflow_email_digest_items TO wrongform_app;
GRANT UPDATE (requested_at) ON core.workflow_email_digests TO wrongform_app;

CREATE OR REPLACE VIEW core.tenant_member_directory WITH (security_barrier = true) AS
  SELECT m.tenant_id, m.id, m.user_id, u.email::text AS email, u.name,
    m.role_id, m.status, m.created_at, m.revision, u.locale, u.status = 'active' AS user_active,
    u.preferences -> 'workflowInApp' IS DISTINCT FROM 'false'::jsonb AS workflow_in_app,
    COALESCE(u.preferences -> 'workflowEmail' = 'true'::jsonb, false) AS workflow_email,
    COALESCE(u.preferences -> 'workflowDailyDigest' = 'true'::jsonb, false) AS workflow_daily_digest
  FROM core.memberships m JOIN core.users u ON u.id = m.user_id
  WHERE m.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')
    AND m.status IN ('active', 'invited');

RESET ROLE;
