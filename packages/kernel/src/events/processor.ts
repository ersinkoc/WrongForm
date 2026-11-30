import { eventEnvelopeSchema } from './catalog.js'
import { matchesEventPattern } from './consumers.js'
import type { EventConsumers } from './consumers.js'
import type { Outbox } from './outbox.js'

export type EventConsumption = 'consumed' | 'duplicate' | 'inactive'

export class EventProcessor {
  constructor(
    private readonly outbox: Outbox,
    private readonly consumers: EventConsumers,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async consume(consumerId: string, input: unknown, signal: AbortSignal = new AbortController().signal): Promise<EventConsumption> {
    signal.throwIfAborted()
    const event = eventEnvelopeSchema.parse(input)
    const subscription = this.consumers.get(consumerId)
    if (!subscription?.handler || !matchesEventPattern(event.type, subscription.pattern) ||
        (event.tenantId === null && subscription.owner.trust !== 'core')) return 'inactive'

    const { handler, owner } = subscription
    const origin = {
      tenantId: event.tenantId, actor: { kind: 'plugin', id: owner.id } as const,
      requestId: event.correlationId, now: this.now(),
    }
    const subscriptionRemoved = new Error('Event subscription changed')
    try {
      return await this.outbox.transaction(origin, async transaction => {
        if (event.tenantId !== null) {
          const enabled = await transaction.query(`
            SELECT 1 FROM core.tenant_plugins
            WHERE tenant_id = $1 AND plugin_id = $2 AND enabled
            FOR SHARE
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
        if (this.consumers.get(consumerId) !== subscription) throw subscriptionRemoved
        await handler(event, { transaction, signal })
        signal.throwIfAborted()
        return 'consumed'
      }, event)
    } catch (error) {
      if (error === subscriptionRemoved) return 'inactive'
      throw error
    }
  }
}
