import { v } from '@oxog/vld'

const strings = v.array(v.string())
export const profileSchema = v.object({
  user: v.object({ id: v.string(), email: v.string(), name: v.string(), locale: v.string(), isPlatformAdmin: v.boolean() }),
  memberships: v.array(v.object({ tenantId: v.string(), tenantSlug: v.string(), tenantName: v.string(), roleId: v.string() })),
  activeTenantId: v.string().nullable(), permissions: v.object({ tenant: strings, workspaces: v.record(v.string(), strings) }),
})
export const loginSchema = v.union([
  v.object({ mfaRequired: v.literal(false) }), v.object({ mfaRequired: v.literal(true), challengeId: v.string() }),
])
export const verifiedSchema = v.object({ mfaRequired: v.literal(false) })
export const totpSchema = v.object({ secret: v.string(), uri: v.string().startsWith('otpauth://totp/'), expiresAt: v.string() })
export const recoverySchema = v.object({ recoveryCodes: strings })
export const tenantSchema = v.object({ id: v.string(), slug: v.string(), name: v.string(), planId: v.string(),
  settings: v.object({ locale: v.string(), timezone: v.string(), branding: v.object({ primary: v.string().nullable(), primaryContrast: v.string().nullable() }) }),
})
export const usageSchema = v.object({ usage: v.object({ members: v.number() }), limits: v.object({ members: v.number().nullable() }) })
const plugin = v.object({ id: v.string(), version: v.string(), displayName: v.record(v.string()), description: v.record(v.string()),
  status: v.enum(['installed', 'disabled', 'failed']), enabled: v.boolean(), configuredEnabled: v.boolean() })
const audit = v.object({ id: v.string(), seq: v.string(), occurredAt: v.iso.datetime({ offset: true }), action: v.string(),
  actor: v.object({ type: v.enum(['user', 'respondent', 'apiKey', 'system', 'plugin']), id: v.string().nullable() }),
  subject: v.object({ type: v.string(), id: v.string().nullable() }),
})
export const pluginsSchema = v.object({ items: v.array(plugin), nextCursor: v.string().nullable() })
export const auditSchema = v.object({ items: v.array(audit), nextCursor: v.string().nullable() })
const platformTenant = v.object({ id: v.string(), slug: v.string(), name: v.string(), status: v.enum(['active', 'suspended', 'deleted']), planId: v.string() })
export const platformTenantsSchema = v.object({ items: v.array(platformTenant), nextCursor: v.string().nullable() })
export const problemSchema = v.object({ code: v.string(), requestId: v.string().optional() })

export type AccountProfile = v.infer<typeof profileSchema>
export type LoginResult = v.infer<typeof loginSchema>
export type TotpEnrollment = v.infer<typeof totpSchema>
export type TenantDetails = v.infer<typeof tenantSchema>
export type TenantPlugin = v.infer<typeof plugin>
export type AuditEntry = v.infer<typeof audit>
export type PlatformTenant = v.infer<typeof platformTenant>
