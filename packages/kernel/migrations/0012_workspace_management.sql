SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.workspaces ADD COLUMN archived_at timestamptz;
ALTER TABLE core.workspaces ADD COLUMN revision bigint NOT NULL DEFAULT 1;
ALTER TABLE core.workspace_grants ADD COLUMN revoked_at timestamptz;
ALTER TABLE core.workspace_grants ADD COLUMN revision bigint NOT NULL DEFAULT 1;

CREATE TRIGGER workspaces_revision BEFORE UPDATE ON core.workspaces
  FOR EACH ROW EXECUTE FUNCTION core.bump_resource_revision();
CREATE TRIGGER workspace_grants_revision BEFORE UPDATE ON core.workspace_grants
  FOR EACH ROW EXECUTE FUNCTION core.bump_resource_revision();

CREATE INDEX workspaces_live_parent_idx ON core.workspaces (tenant_id, parent_id)
  WHERE archived_at IS NULL;
CREATE INDEX workspace_grants_live_workspace_idx ON core.workspace_grants (tenant_id, workspace_id, id)
  WHERE revoked_at IS NULL;

CREATE FUNCTION core.require_active_workspace() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  target_workspace text;
BEGIN
  IF TG_TABLE_NAME = 'workspaces' THEN
    IF NEW.parent_id IS NULL OR NEW.archived_at IS NOT NULL THEN RETURN NEW; END IF;
    target_workspace := NEW.parent_id;
  ELSE
    IF NEW.revoked_at IS NOT NULL THEN RETURN NEW; END IF;
    target_workspace := NEW.workspace_id;
  END IF;
  PERFORM 1 FROM core.workspaces
    WHERE tenant_id = NEW.tenant_id AND id = target_workspace AND archived_at IS NULL
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The target workspace must be active in this tenant' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER workspaces_active_parent BEFORE INSERT OR UPDATE OF tenant_id, parent_id, archived_at ON core.workspaces
  FOR EACH ROW EXECUTE FUNCTION core.require_active_workspace();
CREATE TRIGGER workspace_grants_active_workspace BEFORE INSERT OR UPDATE OF tenant_id, workspace_id, revoked_at ON core.workspace_grants
  FOR EACH ROW EXECUTE FUNCTION core.require_active_workspace();

RESET ROLE;
