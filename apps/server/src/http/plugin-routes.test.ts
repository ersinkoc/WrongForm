import { v } from '@oxog/vld'
import { createRegistryCatalog, parsePluginManifest, PluginHost, RequestContextStore, ServiceRegistry } from '@wrongform/kernel'
import type { PluginRegistration } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { createHttpApp } from './app.js'
import type { HttpIdentity } from './security.js'

const readiness = { postgres: () => true, migrations: () => true, criticalPlugins: () => true }
const base = 'https://wrongform.test/api/v1/plugins/http-fixture'
const manifest = parsePluginManifest({
  id: 'http-fixture', version: '1.0.0', engine: '*', trust: 'platform', license: 'MIT', author: 'Test',
  displayName: { en: 'Fixture' }, description: { en: 'HTTP fixture' }, entries: {}, integrity: {},
  contributes: ['httpRoutes'], permissions: ['http:routes'],
})

async function fixture() {
  const requests = new RequestContextStore()
  const registries = createRegistryCatalog(tenantId => new Set(tenantId === 'enabled' ? [manifest.id] : []))
  const plugins = new PluginHost(registries, new ServiceRegistry(), true)
  const registration = (revision: number): PluginRegistration => ({
    manifest, approvedPermissions: new Set(['http:routes']),
    setup(ctx) {
      const http = ctx.http ?? expect.unreachable('Expected an HTTP registrar')
      http.route('GET', '/greet/{name}', (_, { params, tenantId }) => Response.json({ name: params.name, tenantId }), { auth: 'public' })
      http.route('GET', '/greet/today', () => Response.json({ revision }, {
        headers: { 'Cache-Control': 'public, max-age=3600', 'CDN-Cache-Control': 'public, max-age=3600',
          'Cloudflare-CDN-Cache-Control': 'public, max-age=3600', 'X-Accel-Expires': '3600' },
      }), { auth: 'public' })
      http.route('HEAD', '/greet/today', () => new Response(null, { headers: { 'X-Fixture': 'head' } }), { auth: 'public' })
      http.route('OPTIONS', '/', () => new Response(null, { status: 204 }), { auth: 'public' })
      http.route('POST', '/messages/{id}', (_, { body, params, tenantId }) => Response.json({
        body, id: params.id, tenantId, scopedTenant: requests.require().tenantId,
      }), { auth: 'admin', permission: 'forms:edit', bodySchema: v.strictObject({ message: v.string().trim().min(1) }) })
      const path = `/revision-${revision}`
      http.route('GET', path, () => Response.json({ revision }), { auth: 'apiKey' })
    },
  })
  await plugins.start([registration(1)])
  const app = createHttpApp({
    version: '1.0.0', readiness, pluginRoutes: { plugins, registries, requests },
    security: {
      authenticate({ request }): HttpIdentity | null {
        const token = request.headers.get('x-fixture-identity')
        if (!token) return null
        const identity = {
          id: 'verified-id', tenantId: token === 'inactive' ? 'inactive' : 'enabled',
          permissions: { tenant: new Set(token === 'no-permission' ? [] : ['forms:edit']), workspaces: new Map() },
        }
        if (token === 'key') return { ...identity, kind: 'apiKey' }
        if (token === 'respondent') return { ...identity, kind: 'respondent' }
        return { ...identity, kind: 'session', csrfToken: 'session-token' }
      },
    },
  })
  return { plugins, registration, request: (path: string, init?: RequestInit) => app.fetch(new Request(base + path, init)) }
}

test('matches plugin-local routes with literal precedence and performs HEAD semantics', async () => {
  const { plugins, request } = await fixture()
  try {
    const result = await request('/greet/Ada%20Lovelace')
    expect(await result.json()).toEqual({ name: 'Ada Lovelace', tenantId: null })
    expect(result.headers.get('cache-control')).toBe('no-store')
    expect(result.headers.get('x-request-id')).toMatch(/^req_/)
    const today = await request('/greet/today')
    expect(today.status).toBe(200)
    expect(today.headers.get('cache-control')).toBe('no-store')
    expect(today.headers.has('cdn-cache-control')).toBe(false)
    expect(today.headers.has('cloudflare-cdn-cache-control')).toBe(false)
    expect(today.headers.has('x-accel-expires')).toBe(false)
    expect(await today.json()).toEqual({ revision: 1 })
    const head = await request('/greet/today', { method: 'HEAD' })
    expect(head.headers.get('x-fixture')).toBe('head')
    expect(await head.text()).toBe('')
    expect((await request('/greet/Ada', { method: 'HEAD' })).status).toBe(200)
    expect((await request('/', { method: 'OPTIONS' })).status).toBe(204)
    expect((await request('/greet/Ada%2FLovelace')).status).toBe(404)
    expect((await request('/greet/%ZZ')).status).toBe(404)
    expect((await request('/greet/Ada', { method: 'POST' })).status).toBe(404)
  } finally { await plugins.stop() }
})

test('enforces identity type, tenant enablement, permission, CSRF and parsed JSON', async () => {
  const { plugins, request } = await fixture()
  const adminPath = '/messages/1'
  const send = (identity?: string, body: BodyInit = '{"message":" hello "}', media = 'application/json', csrf = true) => request(adminPath, {
    method: 'POST', body, headers: {
      'content-type': media, ...(identity ? { 'x-fixture-identity': identity } : {}),
      ...(csrf ? { cookie: '__Host-wf_csrf=session-token', 'x-wf-csrf': 'session-token' } : {}),
    },
  })
  try {
    expect((await send()).status).toBe(401)
    for (const identity of ['key', 'respondent', 'no-permission']) expect((await send(identity)).status).toBe(403)
    expect((await send('inactive')).status).toBe(404)
    expect(await (await send('admin', '{}', 'application/json', false)).json()).toMatchObject({ code: 'auth.csrf_invalid' })
    expect((await send('admin', '{}', 'text/plain')).status).toBe(415)
    expect((await send('admin', '{')).status).toBe(400)
    const invalidEncoding = await send('admin', Buffer.concat([
      Buffer.from('{"message":"'), Buffer.from([0xc3]), Buffer.from('"}'),
    ]))
    expect(invalidEncoding.status).toBe(400)
    expect(await invalidEncoding.json()).toMatchObject({ code: 'http.invalid_json' })
    expect((await send('admin', '{"message":5}')).status).toBe(422)
    expect((await send('admin', '{"message":"hello","format":"sample"}')).status).toBe(422)
    const encoded = '{"message":"hello"}'.padEnd(1_048_576)
    expect((await send('admin', encoded)).status).toBe(200)
    const oversized = await send('admin', encoded + ' ')
    expect(oversized.status).toBe(413)
    expect(await oversized.json()).toMatchObject({ code: 'http.body_too_large' })
    expect(await (await send('admin')).json()).toEqual({ body: { message: 'hello' }, id: '1', tenantId: 'enabled', scopedTenant: 'enabled' })
    expect((await request('/greet/today', { headers: { 'x-fixture-identity': 'inactive' } })).status).toBe(404)
    expect((await request('/revision-1', { headers: { 'x-fixture-identity': 'admin' } })).status).toBe(403)
    expect((await request('/revision-1', { headers: { 'x-fixture-identity': 'key' } })).status).toBe(200)
  } finally { await plugins.stop() }
})

test('serves new route definitions after plugin reload and removes them on shutdown', async () => {
  const { plugins, registration, request } = await fixture()
  const key = { headers: { 'x-fixture-identity': 'key' } }
  try {
    const installed = registration(2)
    await plugins.reload(manifest.id, async () => ({ installations: [installed], failures: [] }))
    expect((await request('/revision-1', key)).status).toBe(404)
    expect(await (await request('/revision-2', key)).json()).toEqual({ revision: 2 })
    expect(await (await request('/greet/today')).json()).toEqual({ revision: 2 })
  } finally { await plugins.stop() }
  expect((await request('/revision-2', key)).status).toBe(404)
})
