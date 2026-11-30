SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.roles ADD COLUMN archived_at timestamptz;
ALTER TABLE core.roles ADD COLUMN revision bigint NOT NULL DEFAULT 1;

ALTER FUNCTION core.bump_platform_resource_revision() RENAME TO bump_resource_revision;
CREATE TRIGGER roles_revision BEFORE UPDATE ON core.roles
  FOR EACH ROW EXECUTE FUNCTION core.bump_resource_revision();

CREATE INDEX memberships_live_role_idx ON core.memberships (tenant_id, role_id)
  WHERE status IN ('active', 'invited');

CREATE FUNCTION core.require_assignable_role() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  assigned_role text;
BEGIN
  IF TG_TABLE_NAME = 'memberships' THEN
    IF NEW.status = 'removed' THEN RETURN NEW; END IF;
    assigned_role := NEW.role_id;
  ELSE
    IF NEW.principal_type <> 'role' THEN RETURN NEW; END IF;
    assigned_role := NEW.principal_id;
  END IF;
  PERFORM 1 FROM core.roles
    WHERE tenant_id = NEW.tenant_id AND id = assigned_role AND archived_at IS NULL
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The assigned role must be active in this tenant' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER memberships_assignable_role BEFORE INSERT OR UPDATE OF tenant_id, role_id, status ON core.memberships
  FOR EACH ROW EXECUTE FUNCTION core.require_assignable_role();
CREATE TRIGGER workspace_grants_assignable_role BEFORE INSERT OR UPDATE OF tenant_id, principal_id, principal_type ON core.workspace_grants
  FOR EACH ROW EXECUTE FUNCTION core.require_assignable_role();

CREATE TABLE core.tenant_creation_requests (
  tenant_id text NOT NULL,
  actor_id text NOT NULL,
  operation text NOT NULL,
  key_hash text NOT NULL,
  request_hash text NOT NULL,
  response jsonb,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, actor_id, operation, key_hash)
);

CREATE INDEX tenant_creation_requests_expiry_idx ON core.tenant_creation_requests (tenant_id, expires_at);

ALTER TABLE core.tenant_creation_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.tenant_creation_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.tenant_creation_requests
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT, UPDATE, DELETE ON core.tenant_creation_requests TO wrongform_app;

RESET ROLE;
