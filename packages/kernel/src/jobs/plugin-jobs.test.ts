import { v } from '@oxog/vld'
import { expect, test, vi } from 'vitest'
import { RequestContextStore } from '../context/request-context.js'
import type { RequestContext } from '../context/request-context.js'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { createRegistryCatalog } from '../registry/catalog.js'
import { createJobDefinition } from './definition.js'
import { PluginJobs } from './plugin-jobs.js'
import type { JobExecution, PluginJobQueue, QueueJobHandler } from './queue.js'

const owner = { id: 'test-plugin', trust: 'platform' } as const
const tenantId = 'tnt_00000000000000000000000001'
const request: RequestContext = {
  tenantId, requestId: 'req_fixture', actor: { kind: 'system' }, locale: 'en',
  permissions: { tenant: new Set(), workspaces: new Map() }, now: new Date('2026-11-30T03:00:00Z'),
}
const signal = new AbortController().signal
const schema = v.strictObject({ message: v.string().default('cron') })

function fixture(cron?: string) {
  const enabled = vi.fn(() => new Set([owner.id]))
  const { jobs: registry } = createRegistryCatalog(enabled)
  const requests = new RequestContextStore()
  const send = vi.fn<PluginJobQueue['send']>().mockResolvedValue('job_direct')
  const ensurePluginQueue = vi.fn<PluginJobQueue['ensurePluginQueue']>(async () => {})
  const writeCronJobs = vi.fn<PluginJobQueue['writeCronJobs']>(async () => {})
  const configureCron = vi.fn<PluginJobQueue['configureCron']>(async () => {})
  const listCronQueues = vi.fn<PluginJobQueue['listCronQueues']>(async () => [])
  const stop = vi.fn(async () => {})
  const workers = new Map<string, QueueJobHandler>()
  const queue: PluginJobQueue = {
    send, ensurePluginQueue, writeCronJobs, configureCron, listCronQueues,
    async work(name, handler) {
      workers.set(name, handler)
      return async () => { workers.delete(name); await stop() }
    },
  }
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValue([{ tenant_id: tenantId }])
  const db: DatabasePools = {
    async withTenant() { throw new Error('Expected a platform scan') },
    withPlatform(_operation, run) { return run({ query }) },
    async close() {},
  }
  const handler = vi.fn()
  registry.register(owner.id, createJobDefinition(owner, 'test', schema, handler, cron ? { cron } : { retryLimit: 2 }))
  const jobs = new PluginJobs(registry, requests, enabled, queue, db, () => request.now)
  return { jobs, registry, requests, workers, handler, send, ensurePluginQueue, enabled, writeCronJobs, configureCron, listCronQueues, stop }
}

test('enqueues only owned and enabled jobs, with tenant-specific singleton keys', async () => {
  const { jobs, requests, send, ensurePluginQueue, enabled } = fixture()
  const type = 'test-plugin.test'
  const data = { message: 'direct' }
  await expect(jobs.enqueue(owner, 'test', data)).rejects.toMatchObject({ code: 'request.no_context' })
  await requests.run(request, async () => {
    await expect(jobs.enqueue(owner, 'missing', data)).rejects.toMatchObject({ code: 'job.not_found' })
    await expect(jobs.enqueue(owner, 'test', { message: 5 })).rejects.toMatchObject({ code: 'job.invalid_payload' })
    await expect(jobs.enqueue(owner, 'test', data, { startAfter: new Date(NaN) })).rejects.toMatchObject({ code: 'job.invalid_options' })
    expect(await jobs.enqueue(owner, 'test', data, { startAfter: request.now, singletonKey: 'shared' })).toBe('job_direct')
    send.mockResolvedValueOnce(null)
    await expect(jobs.enqueue(owner, 'test', data, { singletonKey: 'shared' })).rejects.toMatchObject({ code: 'conflict.job_singleton' })
    enabled.mockReturnValueOnce(new Set())
    await expect(jobs.enqueue(owner, 'test', data)).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  })
  await expect(requests.run({ ...request, tenantId: null }, () => jobs.enqueue(owner, 'test', data)))
    .rejects.toMatchObject({ code: 'plugin.permission_denied' })
  expect(ensurePluginQueue).toHaveBeenCalledExactlyOnceWith(type)
  expect(send.mock.calls[0]).toEqual([
    type, { kind: 'run', payload: data, tenantId, requestId: request.requestId },
    { retryLimit: 2, startAfter: request.now, singletonKey: `tenant:${tenantId}:shared` },
  ])
})

test('restores request scope, skips retired tenants, and sanitizes handler failures', async () => {
  const { jobs, requests, workers, handler, enabled, stop } = fixture()
  const report = vi.fn()
  await jobs.startWorker(report)
  const run = workers.get('test-plugin.test') ?? expect.unreachable('Expected plugin worker')
  const work: JobExecution = { id: 'job_direct', signal, data: { kind: 'run', tenantId, requestId: request.requestId, payload: {} } }
  handler.mockImplementationOnce(() => {
    expect(requests.require()).toMatchObject({ tenantId, actor: { kind: 'plugin', id: owner.id }, requestId: request.requestId })
  })
  await run(work)
  expect(handler).toHaveBeenCalledExactlyOnceWith({ message: 'cron' }, { id: work.id, signal, tenantId, now: request.now })
  enabled.mockReturnValueOnce(new Set())
  await run(work)
  expect(handler).toHaveBeenCalledOnce()
  handler.mockRejectedValueOnce(new Error('Private payload'))
  await expect(run(work)).rejects.toThrow('Plugin job failed')
  expect(report).toHaveBeenCalledWith('execute')
  await jobs.stopWorker()
  expect(stop).toHaveBeenCalledOnce()
})

test('reconciles managed schedules and creates a stable tenant job for a repeated cron tick', async () => {
  const { jobs, workers, writeCronJobs, registry, configureCron, listCronQueues } = fixture('0 6 * * *')
  listCronQueues.mockResolvedValueOnce(['obsolete-plugin.cron']).mockResolvedValueOnce(['test-plugin.test'])
  await jobs.startWorker(() => {})
  expect(configureCron.mock.calls).toEqual([
    ['test-plugin.test', '0 6 * * *'], ['obsolete-plugin.cron', null],
  ])
  const run = workers.get('test-plugin.test') ?? expect.unreachable('Expected cron worker')
  const occurrence = { id: 'job_tick', signal, data: { kind: 'cron' } }
  await run(occurrence)
  await run(occurrence)
  expect(writeCronJobs.mock.calls[0]?.slice(0, 2)).toEqual(writeCronJobs.mock.calls[1]?.slice(0, 2))
  expect(writeCronJobs.mock.calls[0]?.[1]).toEqual([expect.objectContaining({
    id: expect.stringMatching(/^[0-9a-f-]{36}$/), singletonKey: expect.stringMatching(/^cron:[0-9a-f-]{36}$/),
    data: { kind: 'run', tenantId, payload: {}, requestId: occurrence.id },
  })])
  registry.unregisterPlugin(owner.id)
  await jobs.refreshWorker()
  expect(configureCron).toHaveBeenLastCalledWith('test-plugin.test', null)
  expect(workers.size).toBe(0)
  await jobs.stopWorker()
})

test('serializes refreshes and cleans up workers started across a stop boundary', async () => {
  const { jobs, registry, requests, enabled, configureCron, listCronQueues, ensurePluginQueue, send, writeCronJobs } = fixture('0 6 * * *')
  let resolveWork!: () => void
  let workStarted!: () => void
  const started = new Promise<void>(resolve => { workStarted = resolve })
  const gate = new Promise<void>(resolve => { resolveWork = resolve })
  const stopStale = vi.fn(async () => {})
  const work = vi.fn<PluginJobQueue['work']>(async () => {
    workStarted()
    await gate
    return stopStale
  })
  const gated = new PluginJobs(registry, requests, enabled, {
    send, ensurePluginQueue, writeCronJobs, configureCron, listCronQueues, work,
  }, undefined, () => request.now)
  const starting = gated.startWorker(() => {})
  await started
  await gated.stopWorker()
  configureCron.mockClear()
  resolveWork()
  await starting
  expect(stopStale).toHaveBeenCalledOnce()
  expect(configureCron).not.toHaveBeenCalled()

  let workCount = 0
  let releaseConcurrent!: () => void
  const concurrentGate = new Promise<void>(resolve => { releaseConcurrent = resolve })
  const stopOnly = vi.fn(async () => {})
  const serialized = new PluginJobs(registry, requests, enabled, {
    send, ensurePluginQueue, writeCronJobs, configureCron, listCronQueues,
    work: async () => {
      workCount++
      await concurrentGate
      return stopOnly
    },
  }, undefined, () => request.now)
  registry.unregisterPlugin(owner.id)
  await serialized.startWorker(() => {})
  registry.register(owner.id, createJobDefinition(owner, 'test', schema, vi.fn()))
  const firstRefresh = serialized.refreshWorker()
  const secondRefresh = serialized.refreshWorker()
  releaseConcurrent()
  await Promise.all([firstRefresh, secondRefresh])
  expect(workCount).toBe(1)
  await Promise.all([serialized.stopWorker(), serialized.stopWorker()])
  expect(stopOnly).toHaveBeenCalledOnce()
  await jobs.stopWorker()
})
