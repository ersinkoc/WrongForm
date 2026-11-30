import { v } from '@oxog/vld'
import { expect, test, vi } from 'vitest'
import { createRegistryCatalog } from '../registry/catalog.js'
import { ServiceRegistry } from '../services/registry.js'
import { createServerContext } from './context.js'
import { parsePluginManifest } from './manifest.js'

function fixture(contributes: readonly string[] = ['httpRoutes'], grants: readonly string[] = ['http:routes'], declared = true) {
  const manifest = parsePluginManifest({
    id: 'example', version: '1.0.0', engine: '*', trust: 'platform', license: 'MIT', author: 'Test',
    displayName: { en: 'Example' }, description: { en: 'Example plugin' }, entries: {}, integrity: {},
    contributes, permissions: declared ? ['http:routes'] : [],
  })
  const registries = createRegistryCatalog(() => new Set([manifest.id]))
  const session = createServerContext(manifest, registries, new ServiceRegistry(), { approvedPermissions: new Set(grants) })
  return { session, registry: registries.httpRoutes }
}

test.each([[[], ['http:routes'], true], [['httpRoutes'], [], true], [['httpRoutes'], ['http:routes'], false]] as const)(
  'requires an HTTP contribution, declaration and installation approval', (contributes, grants, declared) => {
    const { session } = fixture(contributes, grants, declared)
    expect(() => session.context.http).toThrow(expect.objectContaining({ code: 'plugin.permission_denied' }))
  },
)

test('registers an owned route and passes parsed input and the request signal to its handler', async () => {
  const { session, registry } = fixture()
  const handler = vi.fn(() => Response.json({ ok: true }))
  const http = session.context.http ?? expect.unreachable('Expected the HTTP facade')
  http.route('POST', '/messages/{id}', handler, { auth: 'admin', permission: 'forms:edit', bodySchema: v.string().trim() })
  session.seal()
  const [route] = await registry.forTenant('tenant')
  if (!route) expect.unreachable('Expected the registered route')
  expect(route).toMatchObject({ method: 'POST', path: '/messages/{id}', auth: 'admin', permission: 'forms:edit', pluginId: 'example' })
  const request = new Request('https://wrongform.test/api/v1/plugins/example/messages/test', { method: 'POST' })
  const params = { id: 'test' }
  expect((await route.invoke(request, 'tenant', params, async () => ' hello ')).status).toBe(200)
  expect(handler).toHaveBeenCalledExactlyOnceWith(request, { tenantId: 'tenant', params, body: 'hello', signal: request.signal })
  await expect(route.invoke(request, 'tenant', params, async () => 42)).rejects.toMatchObject({ code: 'validation.failed' })
  expect(() => http.route('GET', '/', handler, { auth: 'public' })).toThrow(expect.objectContaining({ code: 'plugin.registration_closed' }))
  session.revoke()
  await expect(route.invoke(request, 'tenant', params, async () => 'hello')).rejects.toMatchObject({ code: 'plugin.unavailable' })
})

test('rejects invalid and ambiguous path definitions', () => {
  const { session } = fixture()
  const http = session.context.http ?? expect.unreachable('Expected the HTTP facade')
  const handler = () => new Response()
  for (const path of ['//other', '/trail/', '/wild*', '/./status', '/{name}/{name}', '/data%2Fid', '/hello?query=1']) {
    expect(() => http.route('GET', path, handler, { auth: 'public' }), path).toThrow(expect.objectContaining({ code: 'plugin.invalid_route' }))
  }
  http.route('GET', '/messages/{id}', handler, { auth: 'public' })
  expect(() => http.route('GET', '/messages/{other}', handler, { auth: 'admin' })).toThrow(expect.objectContaining({ code: 'plugin.duplicate_contribution' }))
})

test('skips the retired schema and handler when revocation happens while the request body is pending', async () => {
  const { session, registry } = fixture()
  const http = session.context.http ?? expect.unreachable('Expected the HTTP facade')
  const transform = vi.fn((value: string) => value)
  const handler = vi.fn(() => new Response())
  http.route('POST', '/', handler, { auth: 'public', bodySchema: v.string().transform(transform) })
  const [route] = registry.byPlugin('example')
  if (!route) expect.unreachable('Expected the registered route')
  const request = new Request('https://wrongform.test/api/v1/plugins/example/', { method: 'POST' })
  await expect(route.invoke(request, null, {}, async () => {
    session.revoke()
    return 'hello'
  })).rejects.toMatchObject({ code: 'plugin.unavailable' })
  expect(transform).not.toHaveBeenCalled()
  expect(handler).not.toHaveBeenCalled()
})
