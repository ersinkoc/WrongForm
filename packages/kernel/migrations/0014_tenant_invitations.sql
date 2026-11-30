SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.memberships ADD COLUMN invite_expires_at timestamptz;
ALTER TABLE core.memberships ADD COLUMN invite_delivery jsonb;

DROP TRIGGER memberships_revision ON core.memberships;
CREATE TRIGGER memberships_revision
  BEFORE UPDATE OF id, tenant_id, user_id, role_id, status, invite_token_hash, invited_by, created_at, invite_expires_at ON core.memberships
  FOR EACH ROW EXECUTE FUNCTION core.bump_resource_revision();

CREATE OR REPLACE VIEW core.tenant_member_directory WITH (security_barrier = true) AS
  SELECT m.tenant_id, m.id, m.user_id, u.email::text AS email, u.name,
    m.role_id, m.status, m.created_at, m.revision, u.locale, u.status = 'active' AS user_active
  FROM core.memberships m JOIN core.users u ON u.id = m.user_id
  WHERE m.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')
    AND m.status IN ('active', 'invited');

CREATE FUNCTION core.resolve_invitee(scope_id text, actor_kind text, actor_id text, address text, new_user_id text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE recipient_id text;
BEGIN
  IF scope_id IS DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), '') OR NOT EXISTS (
    SELECT 1 FROM core.tenants t JOIN core.memberships m ON t.id = m.tenant_id
    JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    JOIN core.users u ON u.id = m.user_id AND u.status = 'active'
    WHERE t.id = scope_id AND t.status = 'active' AND m.status = 'active' AND r.archived_at IS NULL
      AND 'members:manage' = ANY(r.permissions)
      AND ((actor_kind = 'user' AND m.user_id = actor_id) OR (actor_kind = 'apiKey' AND EXISTS (
        SELECT 1 FROM core.api_keys k WHERE k.tenant_id = scope_id AND k.id = actor_id AND k.created_by = m.user_id
          AND 'members:manage' = ANY(k.scopes) AND k.revoked_at IS NULL
          AND (k.expires_at IS NULL OR k.expires_at > clock_timestamp())
      )))
  ) THEN RETURN NULL; END IF;

  INSERT INTO core.users (id, email, name) VALUES (new_user_id, address, split_part(address, '@', 1))
    ON CONFLICT (email) DO NOTHING;
  SELECT u.id INTO recipient_id FROM core.users u
    WHERE u.email OPERATOR(core.=) address::core.citext AND u.status = 'active' FOR SHARE;
  RETURN recipient_id;
END;
$$;

REVOKE ALL ON FUNCTION core.resolve_invitee(text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.resolve_invitee(text, text, text, text, text) TO wrongform_app;

RESET ROLE;
