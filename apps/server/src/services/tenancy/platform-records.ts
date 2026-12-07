import { v } from '@oxog/vld'
import { planLimitsSchema, planSchema, tenantSchema } from '../../api/schemas/platform-tenancy.js'

export const platformPath = '/api/platform/v1'
export const noStore = { 'Cache-Control': 'no-store' }
export const planColumns = 'id, name, limits, created_at AS "createdAt"'
export const tenantColumns = 'id, slug, name, status, plan_id AS "planId", created_at AS "createdAt", updated_at AS "updatedAt"'
export const storedLimits = planLimitsSchema.partial().transform(limits => ({
  forms: limits.forms ?? null, members: limits.members ?? null, submissionsPerMonth: limits.submissionsPerMonth ?? null,
  storageBytes: limits.storageBytes ?? null, aiTokensPerMonth: limits.aiTokensPerMonth ?? null, customDomains: limits.customDomains ?? null,
  ...(limits.byokUnlimited !== undefined && { byokUnlimited: limits.byokUnlimited }),
}))
const planRow = planSchema.extend({ createdAt: v.date(), limits: storedLimits })
export const tenantRow = tenantSchema.extend({ createdAt: v.date(), updatedAt: v.date() })

export function readPlan(value: unknown) {
  const data = planRow.parse(value)
  return { ...data, createdAt: data.createdAt.toISOString() }
}

export function readTenant(value: unknown) {
  const data = tenantRow.parse(value)
  return { ...data, createdAt: data.createdAt.toISOString(), updatedAt: data.updatedAt.toISOString() }
}
