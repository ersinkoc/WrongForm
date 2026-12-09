import { v } from '@oxog/vld'
import type { EventEnvelope } from '@wrongform/plugin-sdk'
import { pluginIdSchema } from '@wrongform/schema'
import { WfError } from '../errors.js'
import type { SqlExecutor } from '../db/pools.js'
import type { PluginJobQueue } from '../jobs/queue.js'
import type { OutboxTransaction } from './outbox.js'

const consumerName = v.string().regex(/^[a-z][a-z0-9-]{0,39}$/)
const eventPattern = v.string().regex(/^(?:\*|[a-z][a-z0-9_-]*)(?:\.(?:\*|[a-z][a-z0-9_-]*))*$/)

export interface EventConsumerOwner {
  readonly id: string
  readonly trust: 'core' | 'platform'
}

export interface EventSubscription {
  readonly id: string
  readonly owner: EventConsumerOwner
  readonly pattern: string
  readonly handler?: TransactionalEventHandler
  readonly accepts?: (type: string) => boolean
  readonly tenantIndependent?: true
}

export type TransactionalEventHandler = (
  event: EventEnvelope,
  context: { readonly transaction: OutboxTransaction; readonly signal: AbortSignal; readonly now: Date;
    readonly auditTransaction?: SqlExecutor; readonly jobQueue?: Pick<PluginJobQueue, 'send'> },
) => void | Promise<void>

export function matchesEventPattern(type: string, pattern: string): boolean {
  if (pattern === '*') return true
  const segments = type.split('.')
  const expected = pattern.split('.')
  return expected.length === segments.length && expected.every((part, index) => part === '*' || part === segments[index])
}

export function matchesSubscription(type: string, subscription: EventSubscription): boolean {
  return matchesEventPattern(type, subscription.pattern) && (subscription.accepts?.(type) ?? true)
}

export class EventConsumers {
  readonly #subscriptions = new Map<string, EventSubscription>()

  register(
    owner: EventConsumerOwner,
    pattern: string,
    name: string,
    handler?: TransactionalEventHandler,
    accepts?: EventSubscription['accepts'],
  ): EventSubscription {
    if (owner.id === 'core') throw new WfError('event.consumer_invalid', 'The core consumer namespace is reserved')
    return this.#register(owner, pattern, name, { ...(handler ? { handler } : {}), ...(accepts ? { accepts } : {}) })
  }

  registerCore(pattern: string, name: string, handler: TransactionalEventHandler, accepts?: EventSubscription['accepts']): EventSubscription {
    return this.#register({ id: 'core', trust: 'core' }, pattern, name, { handler, tenantIndependent: true, ...(accepts && { accepts }) })
  }

  registerCoreExtension(owner: EventConsumerOwner, name: string, handler: TransactionalEventHandler, accepts: NonNullable<EventSubscription['accepts']>): EventSubscription {
    if (owner.trust !== 'core' || owner.id === 'core') throw new WfError('event.consumer_invalid', 'A trusted core extension is required')
    return this.#register(owner, '*', name, { handler, accepts, tenantIndependent: true })
  }

  #register(owner: EventConsumerOwner, pattern: string, name: string, options: Pick<EventSubscription, 'handler' | 'accepts' | 'tenantIndependent'>): EventSubscription {
    if (!pluginIdSchema.safeParse(owner.id).success || !consumerName.safeParse(name).success ||
        !eventPattern.safeParse(pattern).success) {
      throw new WfError('event.consumer_invalid', 'Invalid event consumer name or pattern')
    }
    const id = `${owner.id}.${name}`
    if (this.#subscriptions.has(id)) throw new WfError('event.consumer_duplicate', `Consumer ${id} already exists`)
    const subscription = Object.freeze({
      id, owner: Object.freeze({ ...owner }), pattern, ...options,
    })
    this.#subscriptions.set(id, subscription)
    return subscription
  }

  get(id: string): EventSubscription | undefined {
    return this.#subscriptions.get(id)
  }

  list(): readonly EventSubscription[] {
    return [...this.#subscriptions.values()]
  }

  match(type: string): readonly EventSubscription[] {
    return [...this.#subscriptions.values()].filter(subscription => matchesSubscription(type, subscription))
  }

  unregisterPlugin(pluginId: string): void {
    if (pluginId === 'core') return
    for (const [id, subscription] of this.#subscriptions) {
      if (subscription.owner.id === pluginId) this.#subscriptions.delete(id)
    }
  }
}
