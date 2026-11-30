import { expect, test, vi } from 'vitest'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { EventCatalog } from './catalog.js'
import { EventConsumers } from './consumers.js'
import { EventDeliveries } from './deliveries.js'
import { Outbox } from './outbox.js'
import { EventProcessor } from './processor.js'

const now = new Date('2026-11-30T03:00:00Z')
const tenantId = 'tnt_00000000000000000000000001'
const event = {
  id: 'evt_00000000000000000000000001', tenantId, type: 'tenant.created', version: 1,
  occurredAt: now.toISOString(), actor: { type: 'system', id: null },
  subject: { type: 'tenant', id: tenantId }, data: { slug: 'demo', planId: 'development' },
  correlationId: 'request',
} as const
const id = 'job_fixture'
const consumer = 'audit-core.test'
const queued = { id, generation: 0, attempt: 1, status: 'queued', event }

function fixture() {
  const query = vi.fn<SqlExecutor['query']>()
  const tx: SqlExecutor = { query, savepoint: run => run({ query }) }
  const withTenant = vi.fn()
  const withPlatform = vi.fn()
  const db: DatabasePools = {
    withTenant(tenant, run) { withTenant(tenant); return run(tx) },
    withPlatform(operation, run) { withPlatform(operation); return run(tx) },
    async close() {},
  }
  const consumers = new EventConsumers()
  const handler = vi.fn()
  consumers.register({ id: 'audit-core', trust: 'core' }, 'tenant.*', 'test', handler)
  const processor = new EventProcessor(new Outbox(db, new EventCatalog()), consumers, () => now)
  const enqueueBatch = vi.fn(async () => {})
  const deliveries = new EventDeliveries(db, processor, { enqueueBatch }, () => now)
  return { deliveries, handler, consumers, withTenant, withPlatform, query, enqueueBatch, tx }
}

test('handles the initial job under its tenant and waits five seconds after a handler error', async () => {
  const { deliveries, handler, query, withTenant } = fixture()
  query.mockResolvedValueOnce([]).mockResolvedValueOnce([queued])
    .mockResolvedValueOnce([{}]).mockResolvedValueOnce([{ event_id: event.id }])
    .mockResolvedValueOnce([{ id }])
  handler.mockRejectedValueOnce(new Error('Do not surface handler details'))
  expect(await deliveries.handle(consumer, { event })).toBe('retry_wait')
  expect(withTenant).toHaveBeenCalledWith(tenantId)
  expect(query.mock.lastCall?.[1]).toEqual([tenantId, id, 'retry_wait', 2, '2026-11-30T03:00:05.000Z'])
})

test('counts ten failures, keeps the last attempt number and lists only dead delivery metadata', async () => {
  const { deliveries, handler, query, withPlatform, tx } = fixture()
  const global = { ...event, tenantId: null }
  query.mockResolvedValueOnce([{ ...queued, event: global, attempt: 10 }])
    .mockResolvedValueOnce([{ event_id: event.id }]).mockResolvedValueOnce([{ id }])
  handler.mockRejectedValueOnce(new Error('Last failure'))
  expect(await deliveries.handle(consumer, { event: global, generation: 0, attempt: 10 })).toBe('dead')
  expect(query.mock.lastCall?.[1]).toEqual([null, id, 'dead', 10, null])
  const row = { id, consumer, eventId: event.id, tenantId: null, attempt: 10 }
  query.mockResolvedValueOnce([row]).mockResolvedValueOnce([{ id }]).mockResolvedValueOnce([])
  expect(await deliveries.listDead('job_next', 3)).toEqual([row])
  expect(query.mock.lastCall?.[1]).toEqual(['job_next', 3])
  const record = vi.fn(async () => {})
  expect(await deliveries.retryDead(id, record)).toBe(true)
  expect(await deliveries.retryDead(id, record)).toBe(false)
  expect(record).toHaveBeenCalledExactlyOnceWith(tx)
  expect(withPlatform.mock.calls).toEqual([['outbox'], ['jobs'], ['jobs'], ['jobs']])
})

test('discards stale jobs and surfaces infrastructure failures before updating the delivery', async () => {
  const { deliveries, handler, query, tx } = fixture()
  const payload = { event, generation: 1, attempt: 1 }
  query.mockResolvedValueOnce([]).mockResolvedValueOnce([queued])
    .mockResolvedValueOnce([{ ...queued, generation: 1, attempt: 2 }])
    .mockResolvedValueOnce([{ ...queued, generation: 1, status: 'finished', event: null }])
  for (let index = 0; index < 4; index++) expect(await deliveries.handle(consumer, payload)).toBe('stale')
  const row = { ...queued, generation: 1 }
  query.mockResolvedValueOnce([{ ...row, event: { ...event, tenantId: null } }])
  await expect(deliveries.handle(consumer, payload)).rejects.toMatchObject({ code: 'event.delivery_mismatch' })
  const failure = new Error('DB connection lost')
  query.mockResolvedValueOnce([row]).mockRejectedValueOnce(failure)
  await expect(deliveries.handle(consumer, payload)).rejects.toBe(failure)
  delete tx.savepoint
  query.mockResolvedValueOnce([row])
  await expect(deliveries.handle(consumer, payload)).rejects.toMatchObject({ code: 'db.savepoint_unavailable' })
  expect(query.mock.calls.some(([sql]) => sql.includes('UPDATE core.event_deliveries'))).toBe(false)
  expect(handler).not.toHaveBeenCalled()
})

test('rolls back a revoked claim or aborted handler and verifies the delivery update', async () => {
  const { deliveries, handler, query, consumers } = fixture()
  const abort = new AbortController()
  const reason = new Error('Cancelled')
  abort.abort(reason)
  const payload = { event, generation: 1, attempt: 1 }
  await expect(deliveries.handle(consumer, payload, abort.signal)).rejects.toBe(reason)
  expect(query).not.toHaveBeenCalled()
  const row = { ...queued, generation: 1 }
  query.mockResolvedValueOnce([row]).mockResolvedValueOnce([{}]).mockImplementationOnce(async () => {
    consumers.unregisterPlugin('audit-core')
    return [{ event_id: event.id }]
  }).mockResolvedValueOnce([{ id }])
  await expect(deliveries.handle(consumer, payload)).resolves.toBe('inactive')
  expect(handler).not.toHaveBeenCalled()
  query.mockResolvedValueOnce([row]).mockResolvedValueOnce([])
  await expect(deliveries.handle(consumer, payload)).rejects.toMatchObject({ code: 'event.delivery_incomplete' })
})

test('enqueues due deliveries in one transaction and validates each scoped state change', async () => {
  const { deliveries, query, enqueueBatch, tx } = fixture()
  const row = { id, event_id: event.id, tenant_id: tenantId, consumer, event, generation: 1, attempt: 2 }
  query.mockResolvedValueOnce([{ ...row, tenant_id: null }])
  await expect(deliveries.enqueueDue()).rejects.toMatchObject({ code: 'event.delivery_mismatch' })
  expect(enqueueBatch).not.toHaveBeenCalled()
  query.mockResolvedValueOnce([row]).mockResolvedValueOnce([{ id }])
  expect(await deliveries.enqueueDue()).toBe(1)
  expect(enqueueBatch.mock.calls).toEqual([[`evt.${consumer}`, [{ event, generation: 1, attempt: 2 }], tx]])
  expect(query.mock.lastCall?.[1]).toEqual([tenantId, [id]])
  query.mockResolvedValueOnce([row]).mockResolvedValueOnce([])
  await expect(deliveries.enqueueDue()).rejects.toMatchObject({ code: 'event.delivery_incomplete' })
})
