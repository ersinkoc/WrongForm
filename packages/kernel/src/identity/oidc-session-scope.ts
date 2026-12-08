// The session row or candidate scope must use the SQL alias s.
export const activeOidcSessionScope = `EXISTS (
  SELECT 1 FROM core.tenants t
  JOIN core.oidc_providers p ON p.tenant_id = t.id
  JOIN core.memberships m ON m.tenant_id = t.id AND m.user_id = s.user_id
  JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
  WHERE t.id = s.active_tenant_id AND t.status = 'active'
    AND p.id = s.oidc_provider_id AND p.revision = s.oidc_provider_revision AND p.enabled
    AND m.status = 'active' AND r.archived_at IS NULL
)`
