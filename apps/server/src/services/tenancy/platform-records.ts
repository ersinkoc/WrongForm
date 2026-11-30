import { v } from '@oxog/vld'
import { planLimitsSchema, planSchema, tenantSchema } from '../../api/schemas/platform-tenancy.js'

export const platformPath = '/api/platform/v1'
export const noStore = { 'Cache-Control': 'no-store' }
export const planColumns = 'id, name, limits, created_at AS "createdAt"'
export const tenantColumns = 'id, slug, name, status, plan_id AS "planId", created_at AS "createdAt", updated_at AS "updatedAt"'
export const storedLimits = planLimitsSchema.partial()
const planRow = planSchema.extend({ createdAt: v.date(), limits: storedLimits })
const tenantRow = tenantSchema.extend({ createdAt: v.date(), updatedAt: v.date() })

export function readPlan(value: unknown) {
  const data = planRow.parse(value)
  const { forms, members, submissionsPerMonth, storageBytes, aiTokensPerMonth, customDomains } = data.limits
  const limits = {
    forms: forms ?? null, members: members ?? null, submissionsPerMonth: submissionsPerMonth ?? null,
    storageBytes: storageBytes ?? null, aiTokensPerMonth: aiTokensPerMonth ?? null, customDomains: customDomains ?? null,
  }
  return { ...data, limits, createdAt: data.createdAt.toISOString() }
}

export function readTenant(value: unknown) {
  const data = tenantRow.parse(value)
  return { ...data, createdAt: data.createdAt.toISOString(), updatedAt: data.updatedAt.toISOString() }
}
