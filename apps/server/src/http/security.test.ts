import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { request as nodeRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RequestContextStore, WfError } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { startServer } from '../main.js'
import { createHttpApp } from './app.js'
import { loadHttpListenerTls, startHttpListener } from './listener.js'
import type { HttpRoute } from './route.js'
import type { HttpIdentity, HttpSecurityOptions } from './security.js'

const readiness = { postgres: () => true, migrations: () => true, criticalPlugins: () => true }
const testUrl = 'http://wrongform.test'
const permissions = { tenant: new Set(['forms:edit']), workspaces: new Map() }

function appWith(routes: readonly HttpRoute[], security?: HttpSecurityOptions) {
  return createHttpApp({ version: '0.0.0', readiness, routes, ...(security ? { security } : {}) })
}

function request(path: string, init?: RequestInit) {
  return new Request(testUrl + path, init)
}

test('keeps CORS permission headers under the application response policy', async () => {
  const headers = {
    'Access-Control-Allow-Origin': 'https://other.example.test',
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET',
    'Access-Control-Allow-Private-Network': 'true',
    'Access-Control-Expose-Headers': 'ETag',
    'Access-Control-Max-Age': '60',
  }
  const app = appWith([{
    method: 'get', path: '/profile', operationId: 'readProfile', summary: 'Read profile fixture',
    responses: { 200: { description: 'Profile fixture' } },
    handler: () => Response.json({ name: 'Example' }, { headers: { ...headers, ETag: '"profile"' } }),
  }])
  const response = await app.fetch(request('/profile', { headers: { Origin: 'https://other.example.test' } }))
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ name: 'Example' })
  expect(response.headers.get('etag')).toBe('"profile"')
  for (const header of Object.keys(headers)) expect(response.headers.has(header), header).toBe(false)
})

function echoAddress(requests: RequestContextStore): HttpRoute {
  return {
    method: 'get', path: '/address', operationId: 'getAddress', summary: 'Resolve address',
    responses: { 200: { description: 'Resolved address' } },
    handler: input => Response.json({ ip: input.clientIp, stored: requests.require().clientIp }),
  }
}

test('prevents storage of API, private file and cookie responses while retaining asset caching', async () => {
  const intermediary = {
    'CDN-Cache-Control': 'public, max-age=600', 'Cloudflare-CDN-Cache-Control': 'public, max-age=600',
    'Vercel-CDN-Cache-Control': 'public, max-age=600', 'Netlify-CDN-Cache-Control': 'public, max-age=600',
    'Surrogate-Control': 'max-age=600', 'X-Accel-Expires': '600', Expires: 'Wed, 01 Jan 2031 00:00:00 GMT',
  }
  const cacheable = {
    ...intermediary, 'Cache-Control': 'public, max-age=600', ETag: '"fixture"',
  }
  const route = (path: HttpRoute['path'], operationId: string, handler: HttpRoute['handler'], authentication?: 'required'): HttpRoute => ({
    method: 'get', path, operationId, summary: 'Cache fixture', responses: { 200: { description: 'Fixture response' } },
    handler, ...(authentication && { authentication }),
  })
  const app = appWith([
    route('/api/v1/unmarked', 'readUnmarkedFixture', () => Response.json({ sample: 'Fixture' })),
    route('/api/public/v1/receipt', 'readReceiptFixture', () => Response.json({ number: 7 }, { headers: cacheable })),
    route('/member-profile', 'readMemberFixture', () => Response.json({ name: 'Fixture' }, { headers: cacheable }), 'required'),
    route('/transient', 'readTransientFixture', () => Response.json({ state: 'Fixture' }, { headers: { ...cacheable, 'Cache-Control': 'No-Store' } })),
    route('/files/fixture', 'readFileFixture', () => new Response('body', { status: 206, headers: {
      ...cacheable, 'Cache-Control': 'private, max-age=600', 'Content-Range': 'bytes 0-3/7',
    } })),
    route('/sign-in-complete', 'setSessionFixture', () => new Response(null, { status: 303, headers: {
      ...cacheable, 'Set-Cookie': 'fixture=one; Secure; HttpOnly', Location: '/admin/',
    } })),
    route('/assets/fixture.js', 'serveAssetFixture', ({ request: input }) => {
      const unchanged = input.headers.has('if-none-match')
      return new Response(unchanged ? null : 'export {}', {
        status: unchanged ? 304 : 200, headers: { ...cacheable, 'Content-Type': 'text/javascript' },
      })
    }),
  ], { authenticate: () => ({ kind: 'session', id: 'editor', tenantId: 'tenant', csrfToken: 'fixture', permissions }) })

  const cases = [
    { path: '/api/v1/unmarked', status: 200 }, { path: '/api/public/v1/receipt', status: 200 },
    { path: '/api/public/v1/receipt', status: 200, method: 'HEAD' }, { path: '/api/missing', status: 404 },
    { path: '/member-profile', status: 200 }, { path: '/sign-in-complete', status: 303 },
    { path: '/transient', status: 200 },
    { path: '/files/fixture', status: 206, cache: 'private, no-store' },
  ]
  for (const { path, status, method = 'GET', cache = 'no-store' } of cases) {
    const response = await app.fetch(request(path, { method }))
    expect(response.status, path).toBe(status)
    expect(response.headers.get('cache-control'), path).toBe(cache)
    for (const header of Object.keys(intermediary)) expect(response.headers.has(header), `${path}: ${header}`).toBe(false)
    if (method === 'HEAD') expect(await response.text()).toBe('')
    if (status === 206) {
      expect(response.headers.get('content-range')).toBe('bytes 0-3/7')
      expect(response.headers.get('etag')).toBe(cacheable.ETag)
    }
    if (status === 303) expect(response.headers.getSetCookie()).toEqual(['fixture=one; Secure; HttpOnly'])
  }
  const asset = '/assets/fixture.js'
  const loaded = await app.fetch(request(asset, { headers: { Cookie: 'fixture=one' } }))
  const unchanged = await app.fetch(request(asset, { headers: { 'If-None-Match': '"fixture"' } }))
  expect(loaded.status).toBe(200)
  expect(unchanged.status).toBe(304)
  for (const response of [loaded, unchanged]) {
    expect(response.headers.get('cache-control')).toBe(cacheable['Cache-Control'])
    expect(response.headers.get('etag')).toBe(cacheable.ETag)
    for (const [header, value] of Object.entries(intermediary)) expect(response.headers.get(header), header).toBe(value)
  }
})

test('uses only the TCP peer and the trusted suffix of the forwarding chain', async () => {
  const requests = new RequestContextStore()
  const app = appWith([echoAddress(requests)], { requests, trustedProxies: ['10.0.0.0/8', '2001:db8:100::/48'] })
  const cases = [
    { peer: '198.51.100.4', forwarded: '198.51.100.9', expected: '198.51.100.4' },
    { peer: '::ffff:a00:1', forwarded: '198.51.100.9, 10.2.0.1', expected: '198.51.100.9' },
    { peer: '10.0.0.1', forwarded: '198.51.100.9, 192.0.2.3, 2001:db8:100::22', expected: '192.0.2.3' },
    { peer: '10.0.0.1', forwarded: '198.51.100.9, invalid, 10.2.0.1', expected: '10.0.0.1' },
    { peer: '2001:db8:100::1', forwarded: '2001:0db8:0:0:0:0:0:12', expected: '2001:db8::12' },
    { peer: undefined, forwarded: '198.51.100.9', expected: null },
  ]
  for (const { peer, forwarded, expected } of cases) {
    const response = await app.fetch(request('/address', { headers: { 'X-Forwarded-For': forwarded } }), peer)
    expect(await response.json()).toEqual({ ip: expected, stored: expected })
  }
  expect(() => appWith([], { trustedProxies: ['10.0.0.0/33'] })).toThrow()
  expect(requests.current()).toBeUndefined()
})

test('the Node HTTP listener supplies the peer address to the request scope', async () => {
  const requests = new RequestContextStore()
  const app = appWith([echoAddress(requests)], { requests })
  const server = await startServer({
    mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 },
    kernel: { jobs: { async startWorker() {} }, async stop() {} }, async closeInfrastructure() {},
  })
  try {
    const origin = `http://127.0.0.1:${server.address?.port}`
    const response = await fetch(`${origin}/address`, { headers: { 'X-Forwarded-For': '198.51.100.9' } })
    expect(await response.json()).toEqual({ ip: '127.0.0.1', stored: '127.0.0.1' })
  } finally {
    await server.stop()
  }
})

test('rejects TRACE at the Node listener before dispatch', async () => {
  const fetch = vi.fn(async () => new Response('Application reached'))
  const listener = await startHttpListener({ app: { fetch }, hostname: '127.0.0.1', port: 0 })
  try {
    const result = await new Promise<{ status: number | undefined; cacheControl: string | undefined; body: string }>((resolve, reject) => {
      const probe = nodeRequest({ host: '127.0.0.1', port: listener.address.port, path: '/healthz', method: 'TRACE' }, async response => {
        try {
          response.setEncoding('utf8')
          let body = ''
          for await (const chunk of response) body += String(chunk)
          resolve({ status: response.statusCode, cacheControl: response.headers['cache-control'], body })
        } catch (error) { reject(error) }
      })
      probe.on('error', reject).end()
    })
    expect(result).toEqual({ status: 501, cacheControl: 'no-store', body: '' })
    expect(fetch).not.toHaveBeenCalled()
  } finally { await listener.stop() }
})

test('refuses missing or invalid HTTPS listener files before opening a listener', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-http-tls-'))
  const certificateFile = join(directory, 'server.crt')
  const keyFile = join(directory, 'server.key')
  const options = { certificateFile, keyFile }
  try {
    await expect(loadHttpListenerTls(options)).rejects.toMatchObject({ code: 'validation.wrongform_http_tls' })
    await Promise.all([writeFile(certificateFile, 'invalid certificate'), writeFile(keyFile, 'invalid key')])
    await expect(loadHttpListenerTls(options)).rejects.toMatchObject({ code: 'validation.wrongform_http_tls' })
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('confines authenticated identity and tenant permissions to the matching async request', async () => {
  const requests = new RequestContextStore()
  const observed = new Map<string, string>()
  const authenticate = vi.fn<NonNullable<HttpSecurityOptions['authenticate']>>(async ({ requestId, request }): Promise<HttpIdentity> => {
    const id = request.headers.get('Authorization') ?? 'fixture'
    expect(requests.require()).toMatchObject({ actor: null, tenantId: null, requestId })
    observed.set(id, requestId)
    await Promise.resolve()
    expect(requests.require().actor).toBeNull()
    return { kind: 'apiKey', id, tenantId: `tenant-${id}`, permissions, locale: 'tr' }
  })
  const app = appWith([{
    method: 'get', path: '/identity', operationId: 'getIdentity', summary: 'Get identity', authentication: 'required',
    responses: { 200: { description: 'Identity' } },
    async handler({ requestId }) {
      await Promise.resolve()
      const { actor, tenantId, locale, permissions } = requests.require()
      return Response.json({ requestId, actor, tenantId, locale, grant: permissions.tenant.has('forms:edit') })
    },
  }], { requests, authenticate })
  const replies = await Promise.all(['first', 'second'].map(async id => {
    const response = await app.fetch(request('/identity', { headers: { Authorization: id } }))
    return response.json()
  }))
  expect(replies).toEqual(['first', 'second'].map(id => ({
    requestId: observed.get(id), actor: { kind: 'apiKey', id }, tenantId: `tenant-${id}`, locale: 'tr', grant: true,
  })))
  await app.fetch(request('/healthz'))
  expect(authenticate).toHaveBeenCalledTimes(2)
  expect(requests.current()).toBeUndefined()
})

test('validates double-submit against the verified session and exempts verified API keys', async () => {
  const handler = vi.fn(() => Response.json({ ok: true }))
  const endpoint = {
    method: 'post', path: '/edit', operationId: 'edit', summary: 'Edit', authentication: 'required',
    responses: { 200: { description: 'Updated' } }, handler,
  } satisfies HttpRoute
  const app = appWith([endpoint], {
    async authenticate({ request }) {
      if (request.headers.get('authorization') === 'Bearer verified') {
        return { kind: 'apiKey', id: 'key_fixture', tenantId: 'tenant', permissions }
      }
      if (request.headers.get('cookie')?.startsWith('__Host-wf_session=verified')) {
        return { kind: 'session', id: 'user_fixture', tenantId: 'tenant', permissions, csrfToken: 'expected-token' }
      }
      return null
    },
  })
  const call = (headers: HeadersInit) => app.fetch(request('/edit', { method: 'POST', headers }))
  const validCookie = '__Host-wf_session=verified; __Host-wf_csrf=expected-token'
  for (const headers of [
    { Cookie: validCookie },
    { Cookie: validCookie, 'X-WF-CSRF': 'wrong-token' },
    { Cookie: '__Host-wf_session=verified; __Host-wf_csrf=other', 'X-WF-CSRF': 'other' },
    { Cookie: validCookie + '; __Host-wf_csrf=expected-token', 'X-WF-CSRF': 'expected-token' },
    { Cookie: validCookie, Authorization: 'Bearer unverified' },
  ]) {
    const blocked = await call(headers)
    expect(blocked.status).toBe(403)
    expect(await blocked.json()).toMatchObject({ code: 'auth.csrf_invalid' })
    expect(blocked.headers.get('content-security-policy')).toContain('frame-ancestors')
  }
  expect(handler).not.toHaveBeenCalled()
  expect((await call({ Cookie: validCookie, 'X-WF-CSRF': 'expected-token' })).status).toBe(200)
  expect((await call({ Authorization: 'Bearer verified' })).status).toBe(200)
  expect((await call({ Authorization: 'Bearer unverified' })).status).toBe(401)
  expect((await appWith([endpoint]).fetch(request('/edit', { method: 'POST' }))).status).toBe(401)
  expect(handler).toHaveBeenCalledTimes(2)
})

test('applies the same security headers to normal responses and errors with unique nonces', async () => {
  const secure = appWith([
    {
      method: 'get', path: '/nonce', operationId: 'getNonce', summary: 'Nonce',
      responses: { 200: { description: 'Nonce' } },
      handler: ({ cspNonce }) => new Response(cspNonce, { headers: [
        ['Content-Type', 'text/plain'],
        ['Content-Security-Policy', 'default-src *'],
        ['X-Content-Type-Options', 'untrusted'],
        ['Set-Cookie', 'first=1'],
        ['Set-Cookie', 'second=2'],
      ] }),
    }, {
      method: 'get', path: '/failure', operationId: 'getFailure', summary: 'Failure',
      responses: { 500: { description: 'Failure' } },
      handler: () => { throw new WfError('internal.failed', 'Private') },
    },
  ], { publicUrl: 'https://forms.example.com' })
  const nonces = new Set<string>()
  for (const [path, status] of [['/nonce', 200], ['/missing', 404], ['/failure', 500]] as const) {
    const response = await secure.fetch(request(path))
    expect(response.status).toBe(status)
    expect(response.headers.get('strict-transport-security')).toBe('max-age=31536000')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    const csp = response.headers.get('content-security-policy')
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).not.toContain("'wasm-unsafe-eval'")
    const nonce = /'nonce-([a-zA-Z0-9+/=]+)'/.exec(csp ?? '')?.[1] ?? expect.unreachable('Expected a CSP nonce')
    expect(nonces.has(nonce)).toBe(false)
    nonces.add(nonce)
    if (status === 200) {
      expect(await response.text()).toBe(nonce)
      expect(response.headers.getSetCookie()).toEqual(['first=1', 'second=2'])
    }
  }
  const direct = await appWith([]).fetch(request('/healthz', { headers: { 'X-Forwarded-Proto': 'https' } }))
  expect(direct.headers.get('strict-transport-security')).toBeNull()
})

test('dispatches documented HEAD operations before GET fallbacks and keeps HEAD-only paths private to that method', async () => {
  const get = vi.fn(() => Response.json({ content: 'GET' }))
  const head = vi.fn(() => new Response(null, { headers: { 'Upload-Offset': '18' } }))
  const descriptor = { path: '/transfers', summary: 'Transfer', responses: { 200: { description: 'Transfer information' } } } as const
  const app = appWith([
    { ...descriptor, method: 'get', operationId: 'readTransfers', handler: get },
    { ...descriptor, method: 'head', operationId: 'readTransferOffset', handler: head },
    { ...descriptor, method: 'head', path: '/offset', operationId: 'readOnlyOffset', handler: head },
  ])
  const response = await app.fetch(request('/transfers', { method: 'HEAD' }))
  expect(response.headers.get('Upload-Offset')).toBe('18')
  expect(await response.text()).toBe('')
  expect(get).not.toHaveBeenCalled()
  expect(await (await app.fetch(request('/transfers'))).json()).toEqual({ content: 'GET' })
  expect((await app.fetch(request('/offset'))).status).toBe(404)
  expect(head).toHaveBeenCalledTimes(1)
  expect(await (await app.fetch(request('/api/v1/openapi.json'))).json()).toMatchObject({
    paths: { '/offset': { head: { operationId: 'readOnlyOffset' } } },
  })
})
