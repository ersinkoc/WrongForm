import type { EventEnvelope } from '@wrongform/plugin-sdk'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import type { PluginJobQueue } from '../jobs/queue.js'
import { eventEnvelopeSchema } from './catalog.js'
import { matchesSubscription } from './consumers.js'
import type { EventConsumers } from './consumers.js'
import type { Outbox, OutboxTransaction } from './outbox.js'

export type EventConsumption = 'consumed' | 'duplicate' | 'inactive'

export class EventAttemptFailed extends Error {
  constructor(cause: unknown) {
    super('Event handler failed', { cause })
  }
}

export class EventSubscriptionChanged extends Error {}

export class EventProcessor {
  constructor(
    private readonly outbox: Outbox,
    private readonly consumers: EventConsumers,
    private readonly now: () => Date = () => new Date(),
    private readonly primary?: Pick<DatabasePools, 'withTenant'>,
    private readonly jobQueue?: Pick<PluginJobQueue, 'send'>,
  ) {}

  async consume(consumerId: string, input: unknown, signal: AbortSignal = new AbortController().signal): Promise<EventConsumption> {
    const event = eventEnvelopeSchema.parse(input)
    const delivery = this.prepare(consumerId, event, signal)
    if (!delivery) return 'inactive'
    try {
      return await this.outbox.transaction(delivery.origin, delivery.run, event)
    } catch (error) {
      if (error instanceof EventSubscriptionChanged) return 'inactive'
      if (error instanceof EventAttemptFailed) throw error.cause
      throw error
    }
  }

  async consumeWithin(consumerId: string, event: EventEnvelope, sql: SqlExecutor, signal: AbortSignal): Promise<EventConsumption> {
    const delivery = this.prepare(consumerId, event, signal)
    return delivery ? delivery.run(this.outbox.bind(sql, delivery.origin, event)) : 'inactive'
  }

  private prepare(consumerId: string, event: EventEnvelope, signal: AbortSignal) {
    signal.throwIfAborted()
    const subscription = this.consumers.get(consumerId)
    if (!subscription?.handler || !matchesSubscription(event.type, subscription) ||
        (event.tenantId === null && subscription.owner.trust !== 'core')) return

    const { handler, owner } = subscription
    const origin = {
      tenantId: event.tenantId, actor: owner.id === 'core' ? { kind: 'system' } as const : { kind: 'plugin', id: owner.id } as const,
      requestId: event.correlationId, now: this.now(),
    }
    const run = async (transaction: OutboxTransaction, primary?: SqlExecutor): Promise<EventConsumption> => {
      if (event.tenantId !== null && !subscription.tenantIndependent) {
        const enabled = await (primary ?? transaction).query(`
          SELECT 1 FROM core.tenant_plugins AS preference
          JOIN core.effective_tenant_plugins($1) AS active USING (plugin_id)
          WHERE preference.tenant_id = $1 AND preference.plugin_id = $2 AND preference.enabled
          FOR SHARE OF preference
        `, [event.tenantId, owner.id])
        if (enabled.length === 0) return 'inactive'
      }
      signal.throwIfAborted()
      if (this.consumers.get(consumerId) !== subscription) return 'inactive'
      const claim = await transaction.query(`
        INSERT INTO core.event_consumptions (consumer, event_id, tenant_id)
        VALUES ($1, $2, $3)
        ON CONFLICT DO NOTHING
        RETURNING event_id
      `, [consumerId, event.id, event.tenantId])
      if (claim.length === 0) return 'duplicate'
      signal.throwIfAborted()
      if (this.consumers.get(consumerId) !== subscription) throw new EventSubscriptionChanged()
      try {
        await handler(event, { transaction, signal, now: origin.now,
          ...(primary && { auditTransaction: primary }), ...(this.jobQueue && { jobQueue: this.jobQueue }) })
      } catch (error) {
        signal.throwIfAborted()
        throw new EventAttemptFailed(error)
      }
      signal.throwIfAborted()
      return 'consumed'
    }
    return {
      origin,
      run: (transaction: OutboxTransaction) => this.primary && event.tenantId !== null
        ? this.primary.withTenant(event.tenantId, sql => run(transaction, sql))
        : run(transaction),
    }
  }
}
