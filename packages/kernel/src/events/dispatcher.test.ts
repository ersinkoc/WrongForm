import { afterEach, expect, test, vi } from 'vitest'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { EventConsumers } from './consumers.js'
import { OutboxDispatcher, startOutboxWorker } from './dispatcher.js'

const tenantId = 'tnt_00000000000000000000000001'

function row(tenant: string | null) {
  const id = `evt_0000000000000000000000000${tenant ? 1 : 2}`
  const payload = {
    id, tenantId: tenant, type: 'tenant.created', version: 1, occurredAt: '2026-11-30T00:00:00.000Z',
    actor: { type: 'system', id: null }, subject: { type: 'tenant', id: 'example' }, data: {}, correlationId: 'request',
  }
  return { id, tenant_id: tenant, type: payload.type, version: 1, payload }
}

function fixture(rows = [row(tenantId), row(null)]) {
  const query = vi.fn<SqlExecutor['query']>(async (sql, values) => {
    if (sql.includes('SKIP LOCKED')) return rows
    if (sql.includes('FROM core.tenant_plugins')) return [{ plugin_id: 'enabled-plugin' }]
    if (sql.includes('UPDATE core.outbox')) return rows.filter(row => row.tenant_id === values?.[0])
    return []
  })
  const tx = { query }
  const db: DatabasePools = {
    async withTenant() { throw new Error('Expected platform dispatcher') },
    withPlatform(_, run) { return run(tx) },
    async close() {},
  }
  const consumers = new EventConsumers()
  consumers.register({ id: 'enabled-plugin', trust: 'platform' }, 'tenant.*', 'consumer')
  consumers.register({ id: 'disabled-plugin', trust: 'platform' }, '*', 'consumer')
  consumers.register({ id: 'audit-core', trust: 'core' }, '*', 'events')
  const enqueueBatch = vi.fn(async () => {})
  const dispatcher = new OutboxDispatcher(db, consumers, { enqueueBatch })
  return { dispatcher, enqueueBatch, query, tx }
}

afterEach(() => { vi.useRealTimers() })

test('matches component wildcards and namespaces each consumer name', () => {
  const consumers = new EventConsumers()
  const owner = { id: 'audit-core', trust: 'core' } as const
  consumers.register(owner, '*', 'all')
  consumers.register(owner, 'payment.*', 'one')
  consumers.register(owner, 'processor.*.created', 'nested')
  expect(consumers.match('payment.created').map(entry => entry.id)).toEqual(['audit-core.all', 'audit-core.one'])
  expect(consumers.match('processor.invoice.created').map(entry => entry.id)).toEqual(['audit-core.all', 'audit-core.nested'])
  expect(consumers.match('processor.invoices.invoice.created').map(entry => entry.id)).toEqual(['audit-core.all'])
  expect(() => consumers.register(owner, 'payment.*', 'one')).toThrow(expect.objectContaining({ code: 'event.consumer_duplicate' }))
  expect(() => consumers.register(owner, 'payment.*ed', 'invalid')).toThrow(expect.objectContaining({ code: 'event.consumer_invalid' }))
  consumers.unregisterPlugin(owner.id)
  expect(consumers.match('payment.created')).toEqual([])
})

test('uses the same transaction for enabled deliveries and marks the selected rows afterwards', async () => {
  const { dispatcher, enqueueBatch, query, tx } = fixture()
  expect(await dispatcher.runOnce()).toBe(2)
  expect(enqueueBatch.mock.calls).toEqual([
    ['evt.enabled-plugin.consumer', [{ event: row(tenantId).payload }], tx],
    ['evt.audit-core.events', [{ event: row(null).payload }], tx],
  ])
  expect(query.mock.calls.filter(([statement]) => statement.includes('UPDATE core.outbox')).map(([, values]) => values)).toEqual([
    [tenantId, [row(tenantId).id]], [null, [row(null).id]],
  ])
})

test('leaves outbox rows pending when queueing fails or the stored routing metadata disagrees', async () => {
  const { dispatcher, enqueueBatch, query } = fixture()
  enqueueBatch.mockRejectedValueOnce(new Error('Queue offline'))
  await expect(dispatcher.runOnce()).rejects.toThrow('Queue offline')
  expect(query.mock.calls.some(([statement]) => statement.includes('UPDATE core.outbox'))).toBe(false)
  const bad = fixture([{ ...row(tenantId), payload: row(null).payload }])
  await expect(bad.dispatcher.runOnce()).rejects.toMatchObject({ code: 'event.outbox_mismatch' })
  expect(bad.enqueueBatch).not.toHaveBeenCalled()
})

test('drains on startup, wakes on notices and continues on the one-second poll', async () => {
  vi.useFakeTimers()
  const runOnce = vi.fn(async () => 0).mockResolvedValueOnce(500)
  let notify = () => {}
  const unsubscribe = vi.fn(async () => {})
  const report = vi.fn()
  const stop = await startOutboxWorker({ runOnce }, async wake => { notify = wake; return unsubscribe }, report)
  await vi.advanceTimersByTimeAsync(0)
  expect(runOnce).toHaveBeenCalledTimes(2)
  notify()
  await vi.advanceTimersByTimeAsync(0)
  expect(runOnce).toHaveBeenCalledTimes(3)
  runOnce.mockRejectedValueOnce(new Error('temporary failure'))
  await vi.advanceTimersByTimeAsync(1000)
  expect(runOnce).toHaveBeenCalledTimes(4)
  expect(report).toHaveBeenCalledWith('dispatch')
  await stop()
  await stop()
  expect(unsubscribe).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(1000)
  expect(runOnce).toHaveBeenCalledTimes(4)
})
