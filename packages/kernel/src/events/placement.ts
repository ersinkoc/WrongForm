import type { SqlParameter } from '../db/pools.js'

const primaryEventTypes: readonly string[] = [
  'ai.pricing_updated', 'apikey.created', 'apikey.revoked',
  'domain.archived', 'domain.created', 'domain.restored', 'domain.verified', 'job.retry_requested',
  'member.invited', 'member.joined', 'member.removed', 'member.updated',
  'plan.created', 'plan.updated', 'plugin.config_updated', 'plugin.disabled',
  'plugin.enabled', 'plugin.permissions_approved', 'plugin.secret_updated',
  'role.created', 'role.deleted', 'role.updated', 'tenant.ai_settings_updated',
  'tenant.created', 'tenant.suspended', 'tenant.updated',
  'workspace.created', 'workspace.deleted', 'workspace.grants_changed', 'workspace.updated',
]

export type PrimaryEventStorage = { readonly kind: 'primary' }
export type DedicatedEventStorage = { readonly kind: 'dedicated'; readonly tenantId: string }
export type EventStoragePlacement = PrimaryEventStorage | DedicatedEventStorage

export function isPrimaryEventType(type: string): boolean {
  return primaryEventTypes.includes(type)
}

export function restrictEventStorage(placement: EventStoragePlacement | undefined, row: 'outbox' | 'delivery',
  values: readonly SqlParameter[] = []) {
  if (!placement) return { filter: '', values }
  const type = row === 'outbox' ? 'candidate.type' : "COALESCE(candidate.event->>'type', '')"
  const types = `$${values.length + 1}::text[]`
  if (placement.kind === 'dedicated') return {
    filter: `AND candidate.tenant_id = $${values.length + 2} AND ${type} <> ALL(${types})`,
    values: [...values, primaryEventTypes, placement.tenantId],
  }
  return {
    filter: `AND (candidate.tenant_id IS NULL OR ${type} = ANY(${types}) OR NOT EXISTS (
      SELECT FROM core.tenants AS tenant WHERE tenant.id = candidate.tenant_id AND tenant.db_target <> 'shared'
    ))`,
    values: [...values, primaryEventTypes],
  }
}
