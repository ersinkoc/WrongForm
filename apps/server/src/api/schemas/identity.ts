import { v } from '@oxog/vld'
import { accountProfileSchema, tenantIdSchema } from '@wrongform/kernel'

export const switchTenantSchema = v.strictObject({ tenantId: tenantIdSchema })
export const meSchema = accountProfileSchema.extend({
  activeTenantId: tenantIdSchema.nullable(),
  permissions: v.strictObject({
    tenant: v.array(v.string()),
    workspaces: v.record(v.string(), v.array(v.string())),
  }),
})
