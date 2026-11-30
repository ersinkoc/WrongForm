import { expect, expectTypeOf, test } from 'vitest'
import type { PluginContribution, PluginEntry } from '@wrongform/plugin-sdk'
import { createRegistryCatalog, newId, Registry, RequestContextStore, ServiceRegistry, toProblem, WfError } from './index.js'
import { pluginEntryNames } from './index.js'
import type { RegistryName, RequestContext } from './index.js'

test('keeps the SDK manifest in sync with kernel entry and contribution names', () => {
  expectTypeOf<PluginContribution>().toEqualTypeOf<RegistryName>()
  expectTypeOf<PluginEntry>().toEqualTypeOf<(typeof pluginEntryNames)[number]>()
})

test.each([
  ['forms.not_found', 404, 'Not Found'], ['auth.unauthenticated', 401, 'Unauthorized'],
  ['auth.invalid_credentials', 401, 'Unauthorized'], ['auth.forbidden', 403, 'Forbidden'],
  ['validation.failed', 422, 'Validation failed'], ['conflict.version', 409, 'Conflict'],
  ['rate_limited', 429, 'Too Many Requests'], ['quota.submissions', 402, 'Payment Required'],
  ['plugin.unavailable', 503, 'Service Unavailable'], ['plugin.permission_denied', 500, 'Internal Server Error'],
  ['request.no_context', 500, 'Internal Server Error'],
] as const)('maps %s to a stable problem type and status', (code, status, title) => {
  expect(toProblem(new WfError(code, 'detail'), 'req_test')).toEqual({
    type: `https://wrongform.dev/errors/${code}`, status, title, requestId: 'req_test', code,
    detail: status >= 500 ? title : 'detail',
  })
})

test('does not expose internal causes or unsupported problem details', () => {
  const cause = new Error('internal connection string')
  const error = new WfError('plugin.unavailable', 'internal details', { tenantId: 'tenant' }, cause)
  expect(error.cause).toBe(cause)
  expect(Object.keys(toProblem(error, 'req_test'))).not.toContain('tenantId')
  expect(toProblem(cause, 'req_test')).toMatchObject({ code: 'internal.unexpected', detail: 'Internal Server Error' })
  expect(JSON.stringify(toProblem(error, 'req_test'))).not.toContain('internal details')
  const problem = toProblem(new WfError('validation.failed', 'Validation', {
    issues: [{ path: ['fields', 0], code: 'missing', message: 'Enter a value', private: true }],
  }), 'req_test')
  expect(problem.issues).toEqual([{ path: ['fields', 0], code: 'missing', message: 'Enter a value' }])
  expect(toProblem(new WfError('validation.failed', 'Validation', { issues: 'wrong' }), 'req_test').issues).toBeUndefined()
})

test('registry isolates tenants, freezes definitions and supports host rollback', async () => {
  const enabled = new Map([['a', new Set(['first-plugin'])], ['b', new Set(['second-plugin'])]])
  const registry = new Registry<{ name: string; info: string }>(id => enabled.get(id) ?? new Set())
  const definition = { name: 'field', info: 'one' }
  registry.register('first-plugin', definition)
  registry.register('second-plugin', { name: 'field', info: 'two' })
  definition.info = 'modified'
  expect(registry.get('first-plugin/field')?.info).toBe('one')
  expect(registry.get('missing')).toBeUndefined()
  expect(registry.byPlugin('second-plugin').map(def => def.fullName)).toEqual(['second-plugin/field'])
  expect(registry.list({ pluginIds: [] })).toEqual([])
  expect(registry.list()).toHaveLength(2)
  expect((await registry.forTenant('a')).map(def => def.info)).toEqual(['one'])
  expect((await registry.forTenant('b')).map(def => def.info)).toEqual(['two'])
  expect(await registry.forTenant('other')).toEqual([])
  expect(() => registry.register('first-plugin', definition)).toThrow(expect.objectContaining({ code: 'plugin.duplicate_contribution' }))
  expect(() => registry.register('first-plugin', { name: 'a/b', info: 'bad' })).toThrow(expect.objectContaining({ code: 'plugin.invalid_contribution' }))
  registry.freeze()
  expect(() => registry.register('first-plugin', definition)).toThrow(expect.objectContaining({ code: 'plugin.registry_frozen' }))
  registry.unregisterPlugin('first-plugin')
  expect(await registry.forTenant('a')).toEqual([])
})

test('catalog and services do not share state across kernel instances', () => {
  const one = createRegistryCatalog(() => new Set())
  const two = createRegistryCatalog(() => new Set())
  one.fields.register('example-plugin', { name: 'sample' })
  expect(two.fields.list()).toEqual([])
  expect(Object.keys(one)).toContain('kmsProviders')
  expect(Object.keys(one)).toContain('httpRoutes')
  const services = new ServiceRegistry()
  services.provide('sample-plugin', 'sample.store', { answer: () => 42 })
  services.provide('other-plugin', 'other.store', false)
  expect(services.use('sample.store')).toMatchObject({ answer: expect.any(Function) })
  expect(() => services.provide('other-plugin', 'sample.store', {})).toThrow(expect.objectContaining({ code: 'plugin.duplicate_service' }))
  services.unregisterPlugin('sample-plugin')
  expect(() => services.use('sample.store')).toThrow(expect.objectContaining({ code: 'plugin.service_not_found' }))
  expect(services.use('other.store')).toBe(false)
})

test('request context follows asynchronous work and resets on exit', async () => {
  const context = new RequestContextStore()
  const isolated = new RequestContextStore()
  const make = (tenantId: string): RequestContext => ({
    tenantId, requestId: newId('req'), actor: { kind: 'user', id: 'usr_test' },
    locale: 'en', permissions: { tenant: new Set(['forms:read']), workspaces: new Map() }, now: new Date(0),
  })
  const first = make('tnt_first')
  const second = make('tnt_second')
  expect(first.requestId).toMatch(/^req_[0-9A-HJKMNP-TV-Z]{26}$/)
  expect(context.current()).toBeUndefined()
  expect(() => context.require()).toThrow(expect.objectContaining({ code: 'request.no_context' }))
  expect(await Promise.all([first, second].map(entry => context.run(entry, async () => {
    await Promise.resolve()
    expect(isolated.current()).toBeUndefined()
    return context.require()
  })))).toEqual([first, second])
  expect(context.current()).toBeUndefined()
})
