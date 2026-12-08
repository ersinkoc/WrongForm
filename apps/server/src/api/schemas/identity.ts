import { v } from '@oxog/vld'
import { accountProfileSchema, accountSessionId, tenantIdSchema } from '@wrongform/kernel'

export const switchTenantSchema = v.strictObject({ tenantId: tenantIdSchema })
export const meSchema = accountProfileSchema.extend({
  activeTenantId: tenantIdSchema.nullable(),
  permissions: v.strictObject({
    tenant: v.array(v.string()),
    workspaces: v.record(v.string(), v.array(v.string())),
  }),
})

export const accountSessionsPage = v.strictObject({
  items: v.array(v.strictObject({
    id: accountSessionId, current: v.boolean(),
    method: v.enum(['password', 'magic-link', 'passkey', 'oidc', 'saml']).nullable(),
    ip: v.string().nullable(), userAgent: v.string().max(512).nullable(),
    createdAt: v.iso.datetime(), expiresAt: v.iso.datetime(),
  })),
  nextCursor: v.string().nullable(),
})
