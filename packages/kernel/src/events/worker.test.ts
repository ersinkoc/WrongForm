import { afterEach, expect, test, vi } from 'vitest'
import type { JobExecution, QueueJobHandler, WorkerJobQueue } from '../jobs/queue.js'
import { EventConsumers } from './consumers.js'
import { startEventWorker } from './worker.js'

const owner = { id: 'audit-core', trust: 'core' } as const
const execution: JobExecution = { id: 'job_fixture', data: { event: {} }, signal: new AbortController().signal }

function fixture() {
  const consumers = new EventConsumers()
  const handlers = new Map<string, QueueJobHandler>()
  const offWork = vi.fn(async (name: string) => { handlers.delete(name) })
  const queue = {
    ensureQueue: vi.fn<WorkerJobQueue['ensureQueue']>(async () => {}),
    work: vi.fn(async (name: string, handler: QueueJobHandler) => {
      handlers.set(name, handler)
      return () => offWork(name)
    }),
  }
  const dispatcher = { runOnce: vi.fn(async () => 0) }
  const deliveries = { enqueueDue: vi.fn(async () => 0), handle: vi.fn(async () => 'consumed' as const) }
  const unsubscribe = vi.fn(async () => {})
  const report = vi.fn()
  function start(canConsume?: (consumerId: string) => boolean) {
    return startEventWorker({ consumers, queue, dispatcher, deliveries, subscribe: async () => unsubscribe, report,
      ...(canConsume && { canConsume }) })
  }
  return { consumers, queue, dispatcher, deliveries, unsubscribe, report, offWork, handlers, start }
}

afterEach(() => { vi.useRealTimers() })

test('starts and refreshes local workers before dispatching, then drains on shutdown', async () => {
  vi.useFakeTimers()
  const { start, consumers, queue, deliveries, dispatcher, offWork, handlers, unsubscribe } = fixture()
  consumers.register(owner, '*', 'all', () => {})
  consumers.register(owner, '*', 'route-only')
  const stop = await start()
  await vi.advanceTimersByTimeAsync(0)
  expect(queue.ensureQueue.mock.calls).toEqual([['evt.audit-core.all']])
  expect(queue.ensureQueue.mock.invocationCallOrder[0]).toBeLessThan(dispatcher.runOnce.mock.invocationCallOrder[0] ?? 0)
  await handlers.get('evt.audit-core.all')?.(execution)
  expect(deliveries.handle).toHaveBeenCalledWith('audit-core.all', execution.data, execution.signal)

  consumers.unregisterPlugin(owner.id)
  consumers.register(owner, 'tenant.*', 'tenants', () => {})
  await vi.advanceTimersByTimeAsync(1_000)
  expect(queue.ensureQueue.mock.calls).toEqual([['evt.audit-core.all'], ['evt.audit-core.tenants']])
  expect(offWork).toHaveBeenCalledWith('evt.audit-core.all')
  expect(deliveries.enqueueDue).toHaveBeenCalledTimes(2)
  await Promise.all([stop(), stop()])
  expect(unsubscribe).toHaveBeenCalledOnce()
  expect(offWork.mock.calls).toEqual([['evt.audit-core.all'], ['evt.audit-core.tenants']])
  expect(handlers.size).toBe(0)
  await vi.advanceTimersByTimeAsync(1000)
  expect(dispatcher.runOnce).toHaveBeenCalledTimes(2)
})

test('prepares queues before dispatch while deferring unsupported target handlers', async () => {
  vi.useFakeTimers()
  const { start, consumers, queue, deliveries, handlers } = fixture()
  const ready = consumers.register(owner, '*', 'ready', () => {})
  const parked = consumers.register(owner, '*', 'parked', () => {})
  const allowed = new Set([ready.id])
  const stop = await start(id => allowed.has(id))
  try {
    await vi.advanceTimersByTimeAsync(0)
    expect(queue.ensureQueue.mock.calls).toEqual([[`evt.${ready.id}`], [`evt.${parked.id}`]])
    expect([...handlers.keys()]).toEqual([`evt.${ready.id}`])
    allowed.add(parked.id)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(queue.ensureQueue).toHaveBeenCalledTimes(2)
    await handlers.get(`evt.${parked.id}`)?.(execution)
    expect(deliveries.handle).toHaveBeenCalledWith(parked.id, execution.data, execution.signal)
  } finally { await stop() }
})

test('allows the retry scan when outbox fails and reports infrastructure failures without payloads', async () => {
  vi.useFakeTimers()
  const { start, consumers, deliveries, dispatcher, handlers, report } = fixture()
  consumers.register(owner, '*', 'all', () => {})
  dispatcher.runOnce.mockRejectedValueOnce(new Error('Outbox error detail'))
  deliveries.enqueueDue.mockResolvedValueOnce(500).mockRejectedValueOnce(new Error('Retry scan failed'))
  const stop = await start()
  try {
    await vi.advanceTimersByTimeAsync(0)
    expect(dispatcher.runOnce).toHaveBeenCalledTimes(2)
    expect(deliveries.enqueueDue).toHaveBeenCalledTimes(2)
    expect(report.mock.calls).toEqual([['dispatch'], ['retries']])
    deliveries.handle.mockRejectedValueOnce(new Error('Private data'))
    await expect(handlers.get('evt.audit-core.all')?.(execution)).rejects.toThrow('Event delivery transaction failed')
    expect(report.mock.lastCall).toEqual(['consume'])
  } finally {
    await stop()
  }
})

test('cleans up already-started workers if startup fails', async () => {
  const { start, consumers, queue, offWork } = fixture()
  consumers.register(owner, '*', 'first', () => {})
  consumers.register(owner, '*', 'second', () => {})
  const failure = new Error('Queue unavailable')
  queue.ensureQueue.mockResolvedValueOnce(undefined).mockRejectedValueOnce(failure)
  await expect(start()).rejects.toBe(failure)
  expect(offWork).toHaveBeenCalledWith('evt.audit-core.first')
})

test('stops remaining deactivated consumers and keeps dispatching when one stop fails', async () => {
  vi.useFakeTimers()
  const { start, consumers, dispatcher, offWork, handlers, report } = fixture()
  const other = { id: 'billing-core', trust: 'core' } as const
  const active = { id: 'forms-core', trust: 'core' } as const
  consumers.register(owner, '*', 'first', () => {})
  consumers.register(other, '*', 'second', () => {})
  consumers.register(active, '*', 'third', () => {})
  offWork.mockImplementationOnce(async () => { throw new Error('stop failed') })
  const stop = await start()
  try {
    await vi.advanceTimersByTimeAsync(0)
    consumers.unregisterPlugin(owner.id)
    consumers.unregisterPlugin(other.id)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(handlers.has('evt.billing-core.second')).toBe(false)
    expect(dispatcher.runOnce).toHaveBeenCalledTimes(2)
    expect(report).toHaveBeenCalledExactlyOnceWith('subscriptions')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(dispatcher.runOnce).toHaveBeenCalledTimes(3)
  } finally {
    await stop()
  }
})
