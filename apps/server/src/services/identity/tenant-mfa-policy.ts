import { v } from '@oxog/vld'
import { tenantSecurityPolicySchema } from '@wrongform/kernel'
import type { AdminSession } from '@wrongform/kernel'

export const tenantMfaConfiguration = v.strictObject({
  requirement: tenantSecurityPolicySchema.shape.mfa,
  methods: tenantSecurityPolicySchema.shape.allowedMfaMethods,
})
type TenantMfaConfiguration = v.infer<typeof tenantMfaConfiguration>
export type FactorSession = Pick<AdminSession, 'primaryMethod'> & Partial<Pick<AdminSession, 'mfaMethod'>>

export function tenantRequiresMfa(requirement: TenantMfaConfiguration['requirement'], role: string) {
  return requirement === 'required' || (typeof requirement === 'object' && requirement.requiredForRoles.includes(role))
}

export function tenantMfaSatisfied(methods: TenantMfaConfiguration['methods'], session: FactorSession) {
  return methods.some(method => method === session.mfaMethod || (method === 'passkey' && session.primaryMethod === 'passkey'))
}

export function tenantMfaSupportsSso(policy: { readonly mfa: TenantMfaConfiguration['requirement']; readonly allowedMfaMethods: TenantMfaConfiguration['methods'] }) {
  return policy.mfa === 'optional' || policy.allowedMfaMethods.includes('totp')
}
