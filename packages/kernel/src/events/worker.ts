import type { WorkerJobQueue } from '../jobs/queue.js'
import type { EventConsumers } from './consumers.js'
import type { EventDeliveries } from './deliveries.js'
import { startOutboxWorker } from './dispatcher.js'
import type { OutboxDispatcher, SubscribeOutbox } from './dispatcher.js'

export type EventWorkerStage = 'listen' | 'dispatch' | 'subscriptions' | 'retries' | 'consume'

export interface EventWorkerOptions {
  readonly consumers: EventConsumers
  readonly dispatcher: Pick<OutboxDispatcher, 'runOnce'>
  readonly deliveries: Pick<EventDeliveries, 'enqueueDue' | 'handle'>
  readonly queue: WorkerJobQueue
  readonly subscribe: SubscribeOutbox
  readonly canConsume?: (consumerId: string) => boolean
  report(stage: EventWorkerStage): void
}

export async function startEventWorker(options: EventWorkerOptions): Promise<() => Promise<void>> {
  const { consumers, dispatcher, deliveries, queue, subscribe, canConsume, report } = options
  const workers = new Map<string, () => Promise<void>>()
  const created = new Set<string>()

  async function refreshWorkers(): Promise<void> {
    const registered = consumers.list().filter(consumer => consumer.handler).map(consumer => consumer.id)
    const active = new Set(registered.filter(consumer => canConsume?.(consumer) ?? true))
    for (const consumer of registered) {
      if (workers.has(consumer)) continue
      const name = `evt.${consumer}`
      if (!created.has(name)) {
        await queue.ensureQueue(name)
        created.add(name)
      }
      if (!active.has(consumer)) continue
      const stop = await queue.work(name, async job => {
        try {
          await deliveries.handle(consumer, job.data, job.signal)
        } catch {
          report('consume')
          throw new Error('Event delivery transaction failed')
        }
      })
      workers.set(consumer, stop)
    }
    const stopped: (() => Promise<void>)[] = []
    for (const [consumer, stop] of workers) {
      if (active.has(consumer)) continue
      workers.delete(consumer)
      if (!canConsume) created.delete(`evt.${consumer}`)
      stopped.push(stop)
    }
    if (stopped.length) {
      const results = await Promise.allSettled(stopped.map(async stop => stop()))
      if (results.some(result => result.status === 'rejected')) report('subscriptions')
    }
  }

  async function stopWorkers(): Promise<void> {
    const stopped = await Promise.allSettled([...workers.values()].map(async stop => stop()))
    workers.clear()
    const failures = stopped.flatMap(result => result.status === 'rejected' ? [result.reason] : [])
    if (failures.length) throw new AggregateError(failures, 'Event worker shutdown failed')
  }

  let stopPolling: () => Promise<void>
  try {
    await refreshWorkers()
    stopPolling = await startOutboxWorker({
      async runOnce() {
        const fresh = async () => {
          try { await refreshWorkers() } catch { report('subscriptions'); return 0 }
          return dispatcher.runOnce()
        }
        const [dispatched, retried] = await Promise.allSettled([fresh(), deliveries.enqueueDue()])
        if (dispatched.status === 'rejected') report('dispatch')
        if (retried.status === 'rejected') report('retries')
        return Math.max(dispatched.status === 'fulfilled' ? dispatched.value : 0, retried.status === 'fulfilled' ? retried.value : 0)
      },
    }, subscribe, report)
  } catch (error) {
    try {
      await stopWorkers()
    } catch (cleanup) {
      throw new AggregateError([error, cleanup], 'Event worker startup and cleanup failed', { cause: cleanup })
    }
    throw error
  }

  let shutdown: Promise<void> | undefined
  return () => shutdown ??= (async () => {
    try { await stopPolling() } finally { await stopWorkers() }
  })()
}
