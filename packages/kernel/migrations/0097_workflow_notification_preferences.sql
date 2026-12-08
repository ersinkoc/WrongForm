ALTER TABLE core.users ADD COLUMN preferences jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE core.users ADD CONSTRAINT users_preferences_object_check CHECK (jsonb_typeof(preferences) = 'object');

CREATE OR REPLACE VIEW core.tenant_member_directory WITH (security_barrier = true) AS
  SELECT m.tenant_id, m.id, m.user_id, u.email::text AS email, u.name,
    m.role_id, m.status, m.created_at, m.revision, u.locale, u.status = 'active' AS user_active,
    u.preferences -> 'workflowInApp' IS DISTINCT FROM 'false'::jsonb AS workflow_in_app
  FROM core.memberships m JOIN core.users u ON u.id = m.user_id
  WHERE m.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')
    AND m.status IN ('active', 'invited');
