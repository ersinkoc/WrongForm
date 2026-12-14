import type { tenantSecurityPolicySchema } from './tenant-security-policy.js'

export const hasActiveTotp = `EXISTS (SELECT 1 FROM core.auth_identities a WHERE a.user_id = u.id AND a.provider = 'totp'
                          AND COALESCE(a.data->>'state', 'active') = 'active')`

export function tenantRequiresMfa(requirement: ReturnType<typeof tenantSecurityPolicySchema.parse>['mfa'], role: string) {
  return requirement === 'required' || (typeof requirement === 'object' && requirement.requiredForRoles.includes(role))
}
