import { v } from '@oxog/vld'
import type { DatabasePools } from '../db/pools.js'
import { WfError } from '../errors.js'
import type { JobPayload, TransactionalJobQueue } from '../jobs/queue.js'
import { readEnabledTenantPlugins } from '../plugins/installations.js'
import { eventEnvelopeSchema } from './catalog.js'
import type { EventConsumers } from './consumers.js'
import type { LocalEventNotice, LocalEventNotifications } from './local.js'

const BATCH_SIZE = 500
const POLL_INTERVAL = 1_000
const primaryEventTypes = [
  'ai.pricing_updated', 'apikey.created', 'apikey.revoked',
  'domain.archived', 'domain.created', 'domain.restored', 'domain.verified', 'job.retry_requested',
  'member.invited', 'member.joined', 'member.removed', 'member.updated',
  'plan.created', 'plan.updated', 'plugin.config_updated', 'plugin.disabled',
  'plugin.enabled', 'plugin.permissions_approved', 'plugin.secret_updated',
  'role.created', 'role.deleted', 'role.updated', 'tenant.ai_settings_updated',
  'tenant.created', 'tenant.suspended', 'tenant.updated',
  'workspace.created', 'workspace.deleted', 'workspace.grants_changed', 'workspace.updated',
] as const
const outboxRow = v.strictObject({
  id: v.string(),
  tenant_id: v.string().nullable(),
  type: v.string(),
  version: v.number(),
  payload: v.unknown(),
})

export type OutboxDispatchScope = { readonly kind: 'primary' } | {
  readonly kind: 'dedicated'
  readonly tenantId: string
  readEnabledPlugins(tenantId: string): Promise<ReadonlySet<string>>
}

function outboxClaim(scope: OutboxDispatchScope | undefined) {
  if (scope?.kind === 'dedicated') return {
    filter: 'AND candidate.tenant_id = $1 AND candidate.type <> ALL($2::text[])',
    values: [scope.tenantId, primaryEventTypes],
  }
  if (scope?.kind === 'primary') return {
    filter: `AND (candidate.tenant_id IS NULL OR candidate.type = ANY($1::text[]) OR NOT EXISTS (
      SELECT FROM core.tenants AS tenant WHERE tenant.id = candidate.tenant_id AND tenant.db_target <> 'shared'
    ))`,
    values: [primaryEventTypes],
  }
  return { filter: '', values: [] }
}

export class OutboxDispatcher {
  constructor(
    private readonly db: DatabasePools,
    private readonly consumers: EventConsumers,
    private readonly queue: TransactionalJobQueue,
    private readonly notifications?: LocalEventNotifications,
    private readonly scope?: OutboxDispatchScope,
  ) {}

  async runOnce(): Promise<number> {
    const notices: LocalEventNotice[] = []
    const { filter, values } = outboxClaim(this.scope)
    const count = await this.db.withPlatform('outbox', async tx => {
      const rows = await tx.query(`
        SELECT id, tenant_id, type, version, payload
        FROM core.outbox AS candidate WHERE dispatched_at IS NULL ${filter}
        ORDER BY occurred_at, id LIMIT ${BATCH_SIZE} FOR UPDATE OF candidate SKIP LOCKED
      `, values)
      const deliveries = new Map<string, JobPayload[]>()
      const enabledByTenant = new Map<string, ReadonlySet<string>>()
      const idsByTenant = new Map<string | null, string[]>()
      for (const row of rows) {
        const stored = outboxRow.parse(row)
        const event = eventEnvelopeSchema.parse(stored.payload)
        if (stored.id !== event.id || stored.type !== event.type || stored.tenant_id !== event.tenantId || stored.version !== event.version) {
          throw new WfError('event.outbox_mismatch', 'Stored routing metadata does not match the event')
        }
        const tenant = event.tenantId
        if (this.notifications) notices.push({ id: event.id, type: event.type, tenantId: tenant })
        const ids = idsByTenant.get(tenant) ?? []
        ids.push(event.id)
        idsByTenant.set(tenant, ids)

        const matches = this.consumers.match(event.type)
        if (!matches.length) continue
        let enabled = tenant === null ? undefined : enabledByTenant.get(tenant)
        if (tenant !== null && !enabled && matches.some(consumer => !consumer.tenantIndependent)) {
          enabled = this.scope?.kind === 'dedicated'
            ? await this.scope.readEnabledPlugins(tenant)
            : await readEnabledTenantPlugins(tx, tenant)
          enabledByTenant.set(tenant, enabled)
        }
        for (const consumer of matches) {
          if (tenant === null ? consumer.owner.trust !== 'core' : !consumer.tenantIndependent && !enabled?.has(consumer.owner.id)) continue
          const name = `evt.${consumer.id}`
          const batch = deliveries.get(name) ?? []
          batch.push({ event })
          deliveries.set(name, batch)
        }
      }
      for (const [name, batch] of deliveries) await this.queue.enqueueBatch(name, batch, tx)
      for (const [tenant, ids] of idsByTenant) {
        const updated = await tx.query(`
          UPDATE core.outbox SET dispatched_at = now()
          WHERE tenant_id IS NOT DISTINCT FROM $1 AND id = ANY($2::text[]) AND dispatched_at IS NULL
          RETURNING id
        `, [tenant, ids])
        if (updated.length !== ids.length) throw new WfError('event.outbox_incomplete', 'A selected outbox row could not be dispatched')
      }
      return rows.length
    })
    for (const notice of notices) this.notifications?.publish(notice)
    return count
  }
}

export type SubscribeOutbox = (wake: () => void) => Promise<() => Promise<void>>

export async function startOutboxWorker(
  dispatcher: Pick<OutboxDispatcher, 'runOnce'>,
  subscribe: SubscribeOutbox,
  reportFailure: (stage: 'listen' | 'dispatch') => void,
): Promise<() => Promise<void>> {
  let stopped = false
  let requested = false
  let active: Promise<void> | undefined

  async function drain() {
    while (requested && !stopped) {
      requested = false
      try {
        if (await dispatcher.runOnce() === BATCH_SIZE) requested = true
      } catch {
        requested = false
        reportFailure('dispatch')
        return
      }
    }
  }

  function wake() {
    if (stopped) return
    requested = true
    active ??= drain().finally(() => {
      active = undefined
      if (requested && !stopped) wake()
    })
  }

  let unsubscribe: (() => Promise<void>) | undefined
  try {
    unsubscribe = await subscribe(wake)
  } catch {
    reportFailure('listen')
  }
  const interval = setInterval(wake, POLL_INTERVAL)
  wake()
  let shutdown: Promise<void> | undefined
  return () => shutdown ??= (async () => {
    stopped = true
    clearInterval(interval)
    try { await unsubscribe?.() } finally { await active }
  })()
}
