import { v } from '@oxog/vld'
import { expect, test, vi } from 'vitest'
import type { PluginEventContext } from '@wrongform/plugin-sdk'
import { RequestContextStore } from '../context/request-context.js'
import type { RequestContext } from '../context/request-context.js'
import type { SqlExecutor } from '../db/pools.js'
import { newId } from '../ids.js'
import { createServerContext } from '../plugins/context.js'
import { parsePluginManifest } from '../plugins/manifest.js'
import { createRegistryCatalog } from '../registry/catalog.js'
import { ServiceRegistry } from '../services/registry.js'
import { PluginEvents } from './plugin-events.js'
import { EventProcessor } from './processor.js'

const data = { slug: 'demo', planId: 'development' }
const dataSchema = v.strictObject({ slug: v.string(), planId: v.string() })
const tenantId = newId('tnt')
const now = new Date('2026-11-30T03:00:00Z')
const subject = { type: 'tenant', id: tenantId }
const tenantRequest: RequestContext = {
  tenantId, now, actor: { kind: 'user', id: newId('usr') } as const,
  requestId: newId('req'), locale: 'en', permissions: { tenant: new Set<string>(), workspaces: new Map() },
}
const denied = expect.objectContaining({ code: 'plugin.permission_denied' })

function fixture(trust: 'core' | 'platform' = 'platform', grant = false, audit = false) {
  const requests = new RequestContextStore()
  const query = vi.fn<SqlExecutor['query']>(async (sql) =>
    sql.includes('FROM core.tenant_plugins AS preference') ? [{}] : [{ event_id: 'reserved' }])
  const withTenant = vi.fn()
  const withPlatform = vi.fn()
  const events = new PluginEvents(requests, {
    withTenant(tenant, run) { withTenant(tenant); return run({ query }) },
    withPlatform(operation, run) { withPlatform(operation); return run({ query }) },
    async close() {},
  })
  const manifest = parsePluginManifest({
    id: 'tenant', version: '1.0.0', engine: '*', trust, author: 'WrongForm', license: 'MIT',
    displayName: { en: 'Test' }, description: { en: 'Fixture' }, entries: {}, integrity: {},
    permissions: ['events:subscribe:tenant.created', ...(audit ? ['audit:capture'] : [])],
  })
  const session = createServerContext(manifest, createRegistryCatalog(() => new Set()), new ServiceRegistry(), {
    events, approvedPermissions: new Set(grant ? ['events:subscribe:tenant.created', 'audit:capture'] : []),
  })
  const sdk: PluginEventContext = session.context.events ?? expect.unreachable('Missing plugin event context')
  const processor = new EventProcessor(events.outbox ?? expect.unreachable('Missing outbox'), events.consumers, () => now)
  return { events, session, requests, sdk, processor, query, withTenant, withPlatform }
}

test('audits core events only with approved core trust and within the consumption transaction', async () => {
  expect(() => fixture('platform', true, true).session.context.audit).toThrow(denied)
  expect(() => fixture('core', false, true).session.context.audit).toThrow(denied)
  expect(() => fixture('core', true).session.context.audit).toThrow(denied)
  const { session, sdk, events, processor, query, withTenant } = fixture('core', true, true)
  const audit = session.context.audit ?? expect.unreachable('Missing audit activation facade')
  audit.captureCoreEvents()
  sdk.define('integration.created', 1, dataSchema)
  expect(events.consumers.match('tenant.integration.created')).toEqual([])
  const [consumer] = events.consumers.match('tenant.created')
  expect(consumer).toMatchObject({ id: 'tenant.audit-core-events', tenantIndependent: true })
  session.seal()
  expect(() => audit.captureCoreEvents()).toThrow(expect.objectContaining({ code: 'plugin.registration_closed' }))
  const event = {
    id: newId('evt'), tenantId, type: 'tenant.created', version: 1, occurredAt: now.toISOString(), subject, data,
    actor: { type: 'user', id: tenantRequest.actor?.id }, correlationId: 'request',
  }
  await expect(processor.consume(consumer?.id ?? '', event)).resolves.toBe('consumed')
  expect(withTenant).toHaveBeenCalledExactlyOnceWith(tenantId)
  expect(query.mock.calls).toHaveLength(2)
  expect(query.mock.calls[0]?.[0]).toContain('INSERT INTO core.event_consumptions')
  expect(query.mock.calls[1]?.[0]).toContain('core.write_audit_record(')
  expect(query.mock.calls[1]?.[1]).toContain(event.id)
  expect(query.mock.calls[1]?.[1]).not.toContainEqual(data)
  session.revoke()
  expect(events.consumers.match('tenant.created')).toEqual([])
})

test('matches an unapproved own pattern only against events defined by the plugin', () => {
  const { sdk, events, session } = fixture()
  const handler = vi.fn()
  expect(() => sdk.on('member.*', handler, { consumer: 'forbidden' })).toThrow(denied)
  sdk.on('tenant.*', handler, { consumer: 'prefix-collision' })
  sdk.on('tenant.integration.*', handler, { consumer: 'own' })
  sdk.define('integration.created', 1, dataSchema)
  expect(events.consumers.match('tenant.created')).toEqual([])
  expect(events.consumers.match('tenant.integration.created').map(consumer => consumer.id)).toEqual(['tenant.own'])
  session.seal()
  expect(() => sdk.define('later.created', 1, dataSchema)).toThrow(expect.objectContaining({ code: 'plugin.registration_closed' }))
  session.revoke()
  expect(events.consumers.list()).toEqual([])
  expect(() => events.catalog.parse('tenant.integration.created', data)).toThrow(expect.objectContaining({ code: 'event.not_defined' }))
  expect(() => sdk.on('tenant.*', handler, { consumer: 'later' })).toThrow(denied)
})

test('requires active matching scope when publishing an owned event', async () => {
  const { sdk, session, requests, query, withTenant } = fixture()
  sdk.define('integration.created', 1, dataSchema)
  session.seal()
  await expect(sdk.emit('integration.created', data, { subject })).rejects.toMatchObject({ code: 'request.no_context' })
  await requests.run(tenantRequest, async () => {
    await expect(sdk.emit('integration.created', data, { subject, tenantId: newId('tnt') })).rejects.toThrow(denied)
    await expect(sdk.emit('created', data, { subject })).rejects.toMatchObject({ code: 'event.not_defined' })
    await sdk.emit('integration.created', data, { subject, tenantId })
  })
  await expect(requests.run({ ...tenantRequest, tenantId: null }, () => sdk.emit('integration.created', data, { subject }))).rejects.toThrow(denied)
  expect(withTenant.mock.calls).toEqual([[tenantId]])
  const envelope = query.mock.lastCall?.[1]?.[4]
  expect(envelope).toMatchObject({
    type: 'tenant.integration.created', tenantId, occurredAt: now.toISOString(),
    actor: { type: 'plugin', id: 'tenant' }, correlationId: tenantRequest.requestId,
  })
  session.revoke()
  await expect(sdk.emit('integration.created', data, { subject })).rejects.toThrow(denied)
})

test('restores worker request scope, joins the handler transaction and closes detached work', async () => {
  const { sdk, session, events, requests, query, processor, withTenant } = fixture('platform', true)
  const parent = {
    id: newId('evt'), type: 'tenant.created', version: 1, tenantId, occurredAt: now.toISOString(),
    actor: { type: 'system', id: null }, subject, data, correlationId: 'correlation',
  } as const
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  let detached: Promise<void> | undefined
  const handler = vi.fn<Parameters<PluginEventContext['on']>[1]>(async (event, context) => {
    expect(event).toEqual(parent)
    expect(context).toMatchObject({ now, tenantId, signal: expect.any(AbortSignal) })
    expect(requests.require()).toMatchObject({ tenantId, requestId: 'correlation', actor: { kind: 'plugin', id: 'tenant' } })
    await sdk.emit('integration.created', data, { subject })
    detached = gate.then(() => sdk.emit('integration.created', data, { subject }))
  })
  sdk.on('tenant.created', handler, { consumer: 'approved' })
  sdk.define('integration.created', 1, dataSchema)
  session.seal()
  expect(events.consumers.match(parent.type).map(consumer => consumer.id)).toEqual(['tenant.approved'])
  expect(await processor.consume('tenant.approved', parent)).toBe('consumed')
  release()
  await expect(detached).rejects.toMatchObject({ code: 'event.transaction_closed' })
  expect(withTenant.mock.calls).toEqual([[tenantId]])
  expect(query.mock.lastCall?.[1]?.[4]).toMatchObject({
    type: 'tenant.integration.created', tenantId,
    correlationId: 'correlation', causationId: parent.id,
  })
  expect(requests.current()).toBeUndefined()
})

test('keeps retention rule details in the core audit record', async () => {
  const { session, processor, query } = fixture('core', true, true)
  const audit = session.context.audit ?? expect.unreachable('Missing audit activation facade')
  audit.captureCoreEvents()
  const details = { formId: newId('frm'), publicationId: newId('fv'), action: 'delete', afterDays: 3 }
  const id = newId('evt')
  await expect(processor.consume('tenant.audit-core-events', {
    id, tenantId, type: 'submission.retention_completed', version: 1, occurredAt: now.toISOString(),
    subject: { type: 'submission', id: newId('sub') }, data: details,
    actor: { type: 'system', id: null }, correlationId: 'request',
  })).resolves.toBe('consumed')
  expect(query.mock.lastCall?.[1]).toContainEqual(details)
})


test('keeps scheduled dashboard delivery requests inside core with wildcard plugin subscriptions', () => {
  const { events } = fixture()
  events.subscribe({ id: 'tenant', trust: 'platform' }, '*', 'wildcard', () => {}, true)
  const type = 'core.dashboard_report_requested'
  const core = events.consumers.registerCore(type, 'deliver-dashboard-report', () => {})
  expect(events.consumers.match(type)).toEqual([core])
  expect(events.consumers.match('tenant.created').map(consumer => consumer.id)).toEqual(['tenant.wildcard'])
})
