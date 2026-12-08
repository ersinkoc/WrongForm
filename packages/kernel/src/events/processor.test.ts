import { expect, test, vi } from 'vitest'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { EventCatalog } from './catalog.js'
import { EventConsumers } from './consumers.js'
import { Outbox } from './outbox.js'
import { EventProcessor } from './processor.js'

const tenantId = 'tnt_00000000000000000000000001'
const event = {
  id: 'evt_00000000000000000000000001', tenantId, type: 'tenant.created', version: 1,
  occurredAt: '2026-11-30T00:00:00.000Z', actor: { type: 'system', id: null },
  subject: { type: 'tenant', id: tenantId }, data: { slug: 'demo', planId: 'development' },
  correlationId: 'request',
} as const
const owner = { id: 'example-plugin', trust: 'platform' } as const
const time = new Date('2026-11-30T01:00:00Z')

function fixture(primary?: Pick<DatabasePools, 'withTenant'>) {
  const consumers = new EventConsumers()
  const query = vi.fn<SqlExecutor['query']>(async () => [{ event_id: event.id }])
  const platform = vi.fn()
  const tenant = vi.fn()
  const outbox = new Outbox({
    withTenant(scope, run) { tenant(scope); return run({ query }) },
    withPlatform(operation, run) { platform(operation); return run({ query }) },
    async close() {},
  }, new EventCatalog())
  const processor = new EventProcessor(outbox, consumers, () => time, primary)
  return { consumers, processor, tenant, platform, query }
}

test('reserves a tenant consumption before running the handler and preserves causation', async () => {
  const { consumers, processor, tenant, platform, query } = fixture()
  const { id } = consumers.register(owner, 'tenant.*', 'handle', async (received, { transaction }) => {
    expect(received).toEqual(event)
    expect(query.mock.calls.map(([sql]) => sql)).toEqual([
      expect.stringContaining('JOIN core.effective_tenant_plugins($1)'),
      expect.stringContaining('ON CONFLICT DO NOTHING'),
    ])
    expect(query.mock.calls[0]?.[1]).toEqual([tenantId, owner.id])
    expect(query.mock.calls[0]?.[0]).toContain('WHERE preference.tenant_id = $1 AND preference.plugin_id = $2 AND preference.enabled')
    expect(query.mock.calls[1]?.[1]).toEqual(['example-plugin.handle', event.id, tenantId])
    const child = await transaction.emit('tenant.updated', event.data, { subject: event.subject })
    expect(child).toMatchObject({
      tenantId, actor: { type: 'plugin', id: owner.id }, causationId: event.id,
      correlationId: event.correlationId, occurredAt: time.toISOString(),
    })
  })
  expect(await processor.consume(id, event)).toBe('consumed')
  expect(tenant).toHaveBeenCalledWith(tenantId)
  expect(platform).toHaveBeenCalledTimes(0)
})

test('holds the primary subscription permission while writing the target consumption', async () => {
  const primaryQuery = vi.fn<SqlExecutor['query']>(async () => [{}])
  const primaryTransaction = { query: primaryQuery }
  const closed = vi.fn()
  const { consumers, processor, query } = fixture({
    async withTenant(id, run) {
      expect(id).toBe(tenantId)
      try { return await run(primaryTransaction) } finally { closed() }
    },
  })
  const handler = vi.fn((_event: unknown, { auditTransaction }: { readonly auditTransaction?: SqlExecutor }) => {
    expect(auditTransaction).toBe(primaryTransaction)
    expect(closed).not.toHaveBeenCalled()
  })
  const { id } = consumers.register(owner, 'tenant.*', 'handle', handler)
  expect(await processor.consume(id, event)).toBe('consumed')
  expect(primaryQuery).toHaveBeenCalledWith(expect.stringContaining('FOR SHARE OF preference'), [tenantId, owner.id])
  expect(query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO core.event_consumptions'), [id, event.id, tenantId])
  expect(query).toHaveBeenCalledTimes(1)
  expect(handler).toHaveBeenCalledTimes(1)
  expect(closed).toHaveBeenCalledTimes(1)
  primaryQuery.mockResolvedValueOnce([])
  expect(await processor.consume(id, event)).toBe('inactive')
  expect(handler).toHaveBeenCalledTimes(1)
})

test('skips inactive or mismatched consumers, revoked subscriptions and duplicate deliveries', async () => {
  const { consumers, processor, query } = fixture()
  const handler = vi.fn()
  const { id } = consumers.register(owner, 'tenant.*', 'handle', handler)
  consumers.register(owner, 'tenant.*', 'route-only')
  await expect(processor.consume('unknown', event)).resolves.toBe('inactive')
  await expect(processor.consume('example-plugin.route-only', event)).resolves.toBe('inactive')
  await expect(processor.consume(id, { ...event, type: 'form.created' })).resolves.toBe('inactive')
  await expect(processor.consume(id, { ...event, tenantId: null })).resolves.toBe('inactive')
  expect(query).toHaveBeenCalledTimes(0)
  query.mockResolvedValueOnce([])
  await expect(processor.consume(id, event)).resolves.toBe('inactive')
  query.mockResolvedValueOnce([{}]).mockResolvedValueOnce([])
  await expect(processor.consume(id, event)).resolves.toBe('duplicate')
  query.mockImplementationOnce(async () => {
    consumers.unregisterPlugin(owner.id)
    return [{}]
  })
  await expect(processor.consume(id, event)).resolves.toBe('inactive')
  expect(handler).toHaveBeenCalledTimes(0)

  consumers.register(owner, 'tenant.*', 'handle', handler)
  query.mockResolvedValueOnce([{}]).mockImplementationOnce(async () => {
    consumers.unregisterPlugin(owner.id)
    return [{ event_id: event.id }]
  })
  await expect(processor.consume(id, event)).resolves.toBe('inactive')
  expect(handler).toHaveBeenCalledTimes(0)
})

test('limits platform deliveries to core handlers and surfaces errors or cancellation', async () => {
  const { consumers, processor, platform } = fixture()
  const abort = new AbortController()
  const global = { ...event, tenantId: null }
  const error = new Error('handler failed')
  const { id } = consumers.register({ ...owner, trust: 'core' }, '*', 'handle', () => { throw error })
  await expect(processor.consume(id, global)).rejects.toBe(error)
  expect(platform).toHaveBeenCalledWith('outbox')
  await expect(processor.consume(id, { ...global, version: 0 })).rejects.toThrow()
  const cancelled = consumers.register({ ...owner, trust: 'core' }, '*', 'cancelled', (_event, ctx) => {
    expect(ctx.signal).toBe(abort.signal)
    abort.abort(error)
  })
  await expect(processor.consume(cancelled.id, global, abort.signal)).rejects.toBe(error)
  await expect(processor.consume(cancelled.id, global, abort.signal)).rejects.toBe(error)
})
