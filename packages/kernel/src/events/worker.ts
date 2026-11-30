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
  report(stage: EventWorkerStage): void
}

export async function startEventWorker(options: EventWorkerOptions): Promise<() => Promise<void>> {
  const { consumers, dispatcher, deliveries, queue, subscribe, report } = options
  const workers = new Map<string, () => Promise<void>>()

  async function refreshWorkers(): Promise<void> {
    const active = new Set(consumers.list().filter(consumer => consumer.handler).map(consumer => consumer.id))
    for (const consumer of active) {
      if (workers.has(consumer)) continue
      const name = `evt.${consumer}`
      await queue.ensureQueue(name)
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
    for (const [consumer, stop] of workers) {
      if (active.has(consumer)) continue
      await stop()
      workers.delete(consumer)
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
