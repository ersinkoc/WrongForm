SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.memberships ADD COLUMN revision bigint NOT NULL DEFAULT 1;
CREATE TRIGGER memberships_revision BEFORE UPDATE ON core.memberships
  FOR EACH ROW EXECUTE FUNCTION core.bump_resource_revision();

CREATE INDEX memberships_live_directory_idx ON core.memberships (tenant_id, id)
  WHERE status IN ('active', 'invited');
CREATE INDEX api_keys_live_owner_idx ON core.api_keys (tenant_id, created_by)
  WHERE revoked_at IS NULL;

CREATE VIEW core.tenant_member_directory WITH (security_barrier = true) AS
  SELECT m.tenant_id, m.id, m.user_id, u.email::text AS email, u.name,
    m.role_id, m.status, m.created_at, m.revision
  FROM core.memberships m JOIN core.users u ON u.id = m.user_id
  WHERE m.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')
    AND m.status IN ('active', 'invited');

GRANT SELECT ON core.tenant_member_directory TO wrongform_app;

RESET ROLE;
