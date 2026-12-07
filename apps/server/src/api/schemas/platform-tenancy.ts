import { v } from '@oxog/vld'
import { magicLinkRequestSchema, tenantIdSchema } from '@wrongform/kernel'

export const slugSchema = v.string().regex(/^[a-z0-9][a-z0-9-]{1,47}$/u)
export const planIdSchema = v.string().regex(/^[a-z0-9][a-z0-9_-]{1,47}$/u)
const userId = v.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u)
const name = v.string().trim().min(1).max(160)
const quota = v.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable()
const timestamp = v.iso.datetime({ offset: true })

export const planLimitsSchema = v.strictObject({
  forms: quota, members: quota, submissionsPerMonth: quota, storageBytes: quota, aiTokensPerMonth: quota, customDomains: quota,
  byokUnlimited: v.boolean().exactOptional(),
})
export const createPlanSchema = v.strictObject({ id: planIdSchema, name, limits: planLimitsSchema })
const tenantInput = { slug: slugSchema, name, planId: planIdSchema }
export const createTenantSchema = v.union([
  v.strictObject({ ...tenantInput, ownerUserId: userId }),
  v.strictObject({ ...tenantInput, ownerEmail: magicLinkRequestSchema.shape.email }),
])
export const planSchema = createPlanSchema.extend({ createdAt: timestamp })
export const tenantSchema = v.strictObject({
  id: tenantIdSchema, slug: slugSchema, name, status: v.enum(['active', 'suspended', 'deleted']), planId: planIdSchema,
  createdAt: timestamp, updatedAt: timestamp,
})

export const updatePlanSchema = v.strictObject({
  name: name.exactOptional(), limits: planLimitsSchema.partial().exactOptional(),
}).refine(update => update.name !== undefined || Object.keys(update.limits ?? {}).length > 0, 'Choose at least one plan field to update.')

export const updateTenantSchema = v.strictObject({
  name: name.exactOptional(), planId: planIdSchema.exactOptional(), status: v.enum(['active', 'suspended']).exactOptional(),
}).refine(update => Object.keys(update).length > 0, 'Choose at least one tenant field to update.')

export const plansPageSchema = v.strictObject({ items: v.array(planSchema), nextCursor: v.string().nullable() })
export const tenantsPageSchema = v.strictObject({ items: v.array(tenantSchema), nextCursor: v.string().nullable() })
