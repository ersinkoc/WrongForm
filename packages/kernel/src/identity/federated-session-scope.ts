import type { LoginMethod } from './audit.js'

export type FederatedLoginMethod = 'oidc' | 'saml'

export function isFederatedLogin(method: LoginMethod | null): method is FederatedLoginMethod {
  return method === 'oidc' || method === 'saml'
}

// The session row or candidate scope must use the SQL alias s.
export const unscopedLoginMethod = `COALESCE(s.primary_method, '') NOT IN ('oidc','saml')`
export const activeFederatedSessionScope = `EXISTS (
  SELECT 1 FROM core.tenants t
  JOIN core.memberships m ON m.tenant_id = t.id AND m.user_id = s.user_id
  JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
  WHERE t.id = s.active_tenant_id AND t.status = 'active' AND m.status = 'active' AND r.archived_at IS NULL
    AND (s.primary_method = 'oidc' AND EXISTS (
      SELECT 1 FROM core.oidc_providers p WHERE p.tenant_id = t.id AND p.id = s.oidc_provider_id
        AND p.revision = s.oidc_provider_revision AND p.enabled
    ) OR s.primary_method = 'saml' AND EXISTS (
      SELECT 1 FROM core.saml_providers p WHERE p.tenant_id = t.id AND p.id = s.saml_provider_id
        AND p.revision = s.saml_provider_revision AND p.enabled
    ))
)`
