import type { DatabasePools, SqlExecutor, SqlParameter } from '../db/pools.js'

const primaryEventTypes: readonly string[] = [
  'account.factors_reset', 'ai.pricing_updated', 'apikey.created', 'apikey.revoked',
  'domain.archived', 'domain.created', 'domain.restored', 'domain.verified', 'job.retry_requested',
  'member.invited', 'member.joined', 'member.removed', 'member.updated',
  'plan.created', 'plan.updated', 'plugin.config_updated', 'plugin.disabled',
  'plugin.enabled', 'plugin.permissions_approved', 'plugin.secret_updated',
  'role.created', 'role.deleted', 'role.updated', 'tenant.ai_settings_updated',
  'tenant.created', 'tenant.suspended', 'tenant.updated',
  'workspace.created', 'workspace.deleted', 'workspace.grants_changed', 'workspace.updated',
]

export type PrimaryEventStorage = { readonly kind: 'primary' }
export type DedicatedEventStorage = {
  readonly kind: 'dedicated'
  readonly tenantId: string
  readonly reference: string
  readonly primary: Pick<DatabasePools, 'withPlatform'>
}
export type EventStoragePlacement = PrimaryEventStorage | DedicatedEventStorage

export function withEventAssignment<Result>(placement: EventStoragePlacement | undefined, unassigned: Result,
  run: (authority?: SqlExecutor) => Promise<Result>): Promise<Result> {
  if (placement?.kind !== 'dedicated') return run()
  return placement.primary.withPlatform('outbox', async authority => {
    const [current] = await authority.query(`SELECT id FROM core.tenants
      WHERE id = $1 AND db_target = $2 AND status <> 'deleted' FOR SHARE`,
    [placement.tenantId, `dedicated:${placement.reference}`])
    return current ? run(authority) : unassigned
  })
}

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
