import { v } from '@oxog/vld'
import { expect, test, vi } from 'vitest'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { EventCatalog, eventEnvelopeSchema } from './catalog.js'
import { Outbox } from './outbox.js'

const request = {
  tenantId: 'tnt_00000000000000000000000001',
  requestId: 'req_1',
  actor: { kind: 'user', id: 'usr_1' },
  now: new Date('2026-11-30T12:00:00Z'),
} as const
const input = { slug: 'alpha', planId: 'pln_dev' }
const subject = { type: 'tenant', id: request.tenantId }

function fixture() {
  const query = vi.fn<SqlExecutor['query']>(async () => [])
  const route = vi.fn()
  const db: DatabasePools = {
    withTenant(tenant, run) { route(tenant); return run({ query }) },
    withPlatform(operation, run) { route(operation); return run({ query }) },
    async close() {},
  }
  const catalog = new EventCatalog()
  return { outbox: new Outbox(db, catalog), catalog, query, route }
}

test('writes the versioned envelope and its wakeup in the caller transaction', async () => {
  const { outbox, query, route } = fixture()
  const event = await outbox.transaction(request, async tx => {
    await tx.query('UPDATE core.tenants SET settings = $1 WHERE id = $2', [{}, request.tenantId])
    return tx.emit('tenant.updated', input, { subject })
  })
  expect(route).toHaveBeenCalledWith(request.tenantId)
  expect(event).toMatchObject({
    id: expect.stringMatching(/^evt_[0-9A-HJKMNP-TV-Z]{26}$/), type: 'tenant.updated',
    tenantId: request.tenantId, version: 1, occurredAt: '2026-11-30T12:00:00.000Z',
    actor: { type: 'user', id: 'usr_1' }, correlationId: request.requestId, subject, data: input,
  })
  expect(query).toHaveBeenCalledTimes(2)
  expect(query.mock.calls[1]?.[0]).toContain('pg_notify')
  expect(query.mock.calls[1]?.[1]).toEqual([event.id, event.tenantId, event.type, event.version, event, event.occurredAt])
  expect(eventEnvelopeSchema.parse(event)).toEqual(event)
})

test('uses platform scope for null tenant and preserves the parent event correlation', async () => {
  const { outbox, route } = fixture()
  const origin = { ...request, tenantId: null, actor: { kind: 'system' } as const }
  const parent = await outbox.transaction(origin, tx => tx.emit('tenant.created', input, { subject }))
  const next = await outbox.transaction(origin, tx => tx.emit('tenant.suspended', input, { subject }), parent)
  expect(route).toHaveBeenCalledWith('outbox')
  expect(next).toMatchObject({
    actor: { type: 'system', id: null }, tenantId: null, causationId: parent.id, correlationId: parent.correlationId,
  })
})

test('rejects invalid events before sending a query', async () => {
  const { outbox, catalog, query } = fixture()
  const emit = (name: string, data: unknown) => outbox.transaction(request, tx => tx.emit(name, data, { subject }))
  await expect(emit('tenant.updated', {})).rejects.toMatchObject({ code: 'event.invalid_payload' })
  await expect(emit('tenant.unknown', input)).rejects.toMatchObject({ code: 'event.not_defined' })
  const fullName = catalog.define('custom-plugin', 'sample.emitted', 1, v.unknown())
  const cycle: Record<string, unknown> = {}
  cycle.self = cycle
  await expect(emit(fullName, cycle)).rejects.toMatchObject({ code: 'event.invalid_payload' })
  expect(query).not.toHaveBeenCalled()
})

test('requires ciphertext for team email requests and recognizes terminal delivery outcomes', () => {
  const { catalog } = fixture()
  const deliveryId = 'ntf_00000000000000000000000001'
  const request = { deliveryId, ciphertext: 'encrypted-address', keyVersion: 1 }
  expect(catalog.parse('core.notify_team_requested', request)).toEqual({ version: 1, data: request })
  expect(() => catalog.parse('core.notify_team_requested', { ...request, email: 'recipient@example.test' }))
    .toThrow(expect.objectContaining({ code: 'event.invalid_payload' }))
  const completed = { deliveryId, outcome: 'sent' }
  expect(catalog.parse('core.notify_team_completed', completed)).toEqual({ version: 1, data: completed })
  expect(catalog.parse('core.notify_receipt_completed', { outcome: 'skipped' })).toEqual({ version: 1, data: { outcome: 'skipped' } })
})

test('validates names and versions and retains earlier schemas until the plugin is unloaded', () => {
  const catalog = new EventCatalog()
  const type = catalog.define('custom-plugin', 'payment.captured', 1, v.string())
  catalog.define('custom-plugin', 'payment.captured', 2, v.number())
  expect(catalog.parse(type, 3)).toEqual({ version: 2, data: 3 })
  expect(catalog.parse(type, 'older payload', 1)).toEqual({ version: 1, data: 'older payload' })
  expect(() => catalog.define('custom-plugin', 'payment.captured', 1, v.string())).toThrow(expect.objectContaining({ code: 'event.duplicate' }))
  expect(() => catalog.define('core', 'payment.captured', 1, v.string())).toThrow(expect.objectContaining({ code: 'event.invalid_definition' }))
  expect(() => catalog.define('custom-plugin', 'captured', 1, v.string())).toThrow(expect.objectContaining({ code: 'event.invalid_definition' }))
  expect(() => catalog.define('custom-plugin', 'payment.captured', 0, v.string())).toThrow(expect.objectContaining({ code: 'event.invalid_definition' }))
  catalog.unregisterPlugin('custom-plugin')
  expect(() => catalog.parse(type, 3)).toThrow(expect.objectContaining({ code: 'event.not_defined' }))
  expect(catalog.parse('tenant.created', input)).toEqual({ version: 1, data: input })
})
