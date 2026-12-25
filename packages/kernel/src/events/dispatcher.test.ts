import { afterEach, expect, test, vi } from 'vitest'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { EventConsumers } from './consumers.js'
import { OutboxDispatcher, startOutboxWorker } from './dispatcher.js'
import type { OutboxDispatchScope } from './dispatcher.js'
import { LocalEventNotifications } from './local.js'

const tenantId = 'tnt_00000000000000000000000001'

function row(tenant: string | null, type = 'tenant.created') {
  const id = `evt_0000000000000000000000000${tenant ? 1 : 2}`
  const payload = {
    id, tenantId: tenant, type, version: 1, occurredAt: '2026-11-30T00:00:00.000Z',
    actor: { type: 'system', id: null }, subject: { type: 'tenant', id: 'example' }, data: {}, correlationId: 'request',
  }
  return { id, tenant_id: tenant, type: payload.type, version: 1, payload }
}

function fixture(rows = [row(tenantId), row(null)], notices?: LocalEventNotifications, scope?: OutboxDispatchScope) {
  const query = vi.fn<SqlExecutor['query']>(async (sql, values) => {
    if (sql.includes('SKIP LOCKED')) return rows
    if (sql.includes('FROM core.effective_tenant_plugins')) return [{ plugin_id: 'enabled-plugin' }]
    if (sql.includes('UPDATE core.outbox')) return rows.filter(row => row.tenant_id === values?.[0])
    return []
  })
  const tx = { query }
  const commit = vi.fn()
  const db: DatabasePools = {
    async withTenant() { throw new Error('Expected platform dispatcher') },
    async withPlatform(_, run) {
      const result = await run(tx)
      commit()
      return result
    },
    async close() {},
  }
  const consumers = new EventConsumers()
  consumers.register({ id: 'enabled-plugin', trust: 'platform' }, 'tenant.*', 'consumer')
  consumers.register({ id: 'disabled-plugin', trust: 'platform' }, '*', 'consumer')
  consumers.register({ id: 'audit-core', trust: 'core' }, '*', 'events')
  const enqueueBatch = vi.fn(async () => {})
  const dispatcher = new OutboxDispatcher(db, consumers, { enqueueBatch }, notices, scope)
  return { dispatcher, consumers, enqueueBatch, query, tx, commit }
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

test('restricts primary claims to management or shared content and resolves dedicated subscribers through the primary', async () => {
  const primary = fixture([row(tenantId)], undefined, { kind: 'primary' })
  expect(await primary.dispatcher.runOnce()).toBe(1)
  expect(primary.query.mock.calls[0]).toEqual([
    expect.stringContaining("tenant.db_target <> 'shared'"), [expect.arrayContaining(['member.updated', 'tenant.suspended'])],
  ])
  const content = row(tenantId, 'form.created')
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([{ id: tenantId }]).mockResolvedValueOnce([{ plugin_id: 'content-plugin' }])
  const dedicated = fixture([content], undefined, { kind: 'dedicated', tenantId, reference: 'tenant-a',
    primary: { withPlatform: (_, run) => run({ query }) } })
  dedicated.consumers.register({ id: 'content-plugin', trust: 'platform' }, 'form.*', 'collect')
  expect(await dedicated.dispatcher.runOnce()).toBe(1)
  expect(dedicated.query.mock.calls[0]).toEqual([
    expect.stringContaining('candidate.tenant_id = $2 AND candidate.type <> ALL($1::text[])'),
    [expect.arrayContaining(['member.updated', 'tenant.suspended']), tenantId],
  ])
  expect(dedicated.query.mock.calls.some(([sql]) => sql.includes('core.effective_tenant_plugins'))).toBe(false)
  expect(query.mock.calls).toEqual([
    [expect.stringContaining('FOR SHARE'), [tenantId, 'dedicated:tenant-a']],
    [expect.stringContaining('core.effective_tenant_plugins'), [tenantId]],
  ])
  expect(dedicated.enqueueBatch).toHaveBeenCalledExactlyOnceWith('evt.content-plugin.collect', [{ event: content.payload }], dedicated.tx)
})

test('routes core tasks independently of tenant plugin enablement and reserves their names', async () => {
  const { dispatcher, consumers, enqueueBatch, tx } = fixture([row(tenantId)])
  expect(() => consumers.register({ id: 'core', trust: 'core' }, '*', 'deliver')).toThrow()
  const subscription = consumers.registerCore('tenant.created', 'deliver', () => {})
  consumers.unregisterPlugin('core')
  expect(consumers.get(subscription.id)).toBe(subscription)
  await expect(dispatcher.runOnce()).resolves.toBe(1)
  expect(enqueueBatch).toHaveBeenCalledWith('evt.core.deliver', [{ event: row(tenantId).payload }], tx)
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

test('notifies local listeners only after commit and isolates listener errors', async () => {
  const local = new LocalEventNotifications()
  const payload = row(tenantId)
  const { dispatcher, enqueueBatch, commit } = fixture([payload], local)
  const listener = vi.fn()
  const other = vi.fn()
  local.on('tenant.updated', other)
  local.on('tenant.created', () => { throw new Error('Observer failed') })
  local.on('tenant.created', async () => { throw new Error('Async observer failed') })
  const off = local.on('tenant.created', listener)
  expect(() => local.on('tenant.*', listener)).toThrow()
  enqueueBatch.mockRejectedValueOnce(new Error('Queue failure'))
  await expect(dispatcher.runOnce()).rejects.toThrow('Queue failure')
  expect(commit).not.toHaveBeenCalled()
  expect(listener).not.toHaveBeenCalled()
  expect(await dispatcher.runOnce()).toBe(1)
  expect(commit.mock.invocationCallOrder[0]).toBeLessThan(listener.mock.invocationCallOrder[0] ?? 0)
  expect(listener).toHaveBeenCalledExactlyOnceWith({ id: payload.id, tenantId, type: 'tenant.created' })
  expect(other).not.toHaveBeenCalled()
  off()
  await dispatcher.runOnce()
  expect(listener).toHaveBeenCalledOnce()
  const staleOff = local.on('tenant.created', listener)
  staleOff()
  const activeOff = local.on('tenant.created', listener)
  staleOff()
  local.publish({ id: payload.id, tenantId, type: 'tenant.created' })
  expect(listener).toHaveBeenCalledTimes(2)
  activeOff()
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
