import { v } from '@oxog/vld'

export const tenantMfaMethods = ['totp', 'passkey'] as const
const method = v.enum(tenantMfaMethods)
const requirement = v.union([v.enum(['optional', 'required']), v.strictObject({ requiredForRoles: v.array(v.string()) })])
export const tenantMfaPolicy = v.strictObject({ requirement, methods: v.array(method), availableMethods: v.array(method) })
const role = v.strictObject({ id: v.string(), key: v.string(), name: v.string() })
export const tenantMfaRoleOptions = v.strictObject({ items: v.array(role), nextCursor: v.string().nullable() })

export type TenantMfaMethod = v.infer<typeof method>
export type TenantMfaRequirement = 'optional' | 'required' | { readonly requiredForRoles: readonly string[] }
export interface TenantMfaInput {
  readonly requirement: TenantMfaRequirement
  readonly methods: readonly TenantMfaMethod[]
}
export interface TenantMfaPolicy extends TenantMfaInput {
  readonly availableMethods: readonly TenantMfaMethod[]
}
export type TenantMfaRoleOption = v.infer<typeof role>
