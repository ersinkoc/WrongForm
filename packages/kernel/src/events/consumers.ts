import { v } from '@oxog/vld'
import { pluginIdSchema } from '@wrongform/schema'
import { WfError } from '../errors.js'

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
}

export class EventConsumers {
  readonly #subscriptions = new Map<string, EventSubscription>()

  register(owner: EventConsumerOwner, pattern: string, name: string): EventSubscription {
    if (!pluginIdSchema.safeParse(owner.id).success || !consumerName.safeParse(name).success ||
        !eventPattern.safeParse(pattern).success) {
      throw new WfError('event.consumer_invalid', 'Invalid event consumer name or pattern')
    }
    const id = `${owner.id}.${name}`
    if (this.#subscriptions.has(id)) throw new WfError('event.consumer_duplicate', `Consumer ${id} already exists`)
    const subscription = Object.freeze({ id, owner: Object.freeze({ ...owner }), pattern })
    this.#subscriptions.set(id, subscription)
    return subscription
  }

  match(type: string): readonly EventSubscription[] {
    const segments = type.split('.')
    return [...this.#subscriptions.values()].filter(({ pattern }) => {
      if (pattern === '*') return true
      const expected = pattern.split('.')
      return expected.length === segments.length && expected.every((part, index) => part === '*' || part === segments[index])
    })
  }

  unregisterPlugin(pluginId: string): void {
    for (const [id, subscription] of this.#subscriptions) {
      if (subscription.owner.id === pluginId) this.#subscriptions.delete(id)
    }
  }
}
