import { v } from '@oxog/vld'
import { WfError, problemDetailsSchema } from '@wrongform/kernel'
import { describe, expect, it, vi } from 'vitest'
import { createHttpApp } from './app.js'
import { jsonBodyRoute, jsonResponse } from './json.js'
import { startHttpListener } from './listener.js'
import type { HttpRoute } from './route.js'
import type { HttpSecurityOptions } from './security.js'

const request = v.strictObject({ label: v.string().min(1) })
const response = v.strictObject({ id: v.string(), label: v.string() })
const fixture = jsonBodyRoute({
  method: 'post', path: '/api/v1/fixtures/{id}', operationId: 'createFixture', summary: 'Create fixture', body: request, maxBodyBytes: 1024,
  parameters: [{ name: 'id', in: 'path', required: true, schema: v.string().min(2) }],
  responses: { 201: { description: 'Created', schema: response } },
}, (event, body) => jsonResponse({ id: event.params.id, label: body.label }, 201))

function setup() {
  const postgres = vi.fn(async (): Promise<boolean> => true)
  const migrations = vi.fn(async (): Promise<boolean> => true)
  const criticalPlugins = vi.fn(async (): Promise<boolean> => true)
  const app = createHttpApp({ version: '0.4.0', readiness: { postgres, migrations, criticalPlugins }, routes: [
    fixture,
    {
      method: 'get', path: '/api/v1/unhandled', operationId: 'unhandled', summary: 'Unhandled fixture',
      responses: { 500: { description: 'Internal error' } },
      handler() { throw new WfError('internal.failed', 'private diagnostic', { secret: 'visible only to the service' }) },
    },
  ] })
  return { app, postgres, migrations, criticalPlugins }
}

function makeRequest(path: string, init?: RequestInit) {
  return new Request(`http://wrongform.test${path}`, init)
}

describe('system HTTP application', () => {
  it('separates liveness and readiness and hides dependency errors', async () => {
    const { app, postgres, migrations, criticalPlugins } = setup()
    const live = await app.fetch(makeRequest('/healthz'))
    expect(live.status).toBe(200)
    expect(live.headers.get('cache-control')).toBe('no-store')
    expect(await live.json()).toEqual({ status: 'ok' })
    expect(postgres).not.toHaveBeenCalled()
    const ready = await app.fetch(makeRequest('/readyz'))
    expect(ready.status).toBe(200)
    expect(await ready.json()).toEqual({ status: 'ready' })
    expect([postgres, migrations, criticalPlugins].map(check => check.mock.calls.length)).toEqual([1, 1, 1])
    for (const check of [postgres, migrations, criticalPlugins]) {
      check.mockRejectedValueOnce(new Error('private dependency details'))
      const failed = await app.fetch(makeRequest('/readyz'))
      expect(failed.status).toBe(503)
      expect(failed.headers.get('cache-control')).toBe('no-store')
      expect(await failed.json()).toEqual({ status: 'not_ready' })
    }
    postgres.mockResolvedValueOnce(false)
    expect((await app.fetch(makeRequest('/readyz'))).status).toBe(503)
    expect((await app.fetch(makeRequest('/readyz'))).status).toBe(200)
  })

  it('shares concurrent dependency checks', async () => {
    const { app, postgres, migrations, criticalPlugins } = setup()
    const replies = await Promise.all([app.fetch(makeRequest('/readyz')), app.fetch(makeRequest('/readyz'))])
    expect(replies.map(reply => reply.status)).toEqual([200, 200])
    expect([postgres, migrations, criticalPlugins].map(check => check.mock.calls.length)).toEqual([1, 1, 1])
    expect(replies[0]?.headers.get('x-request-id')).not.toEqual(replies[1]?.headers.get('x-request-id'))
  })

  it('shares a single dependency snapshot between the platform detail and public readiness', async () => {
    const postgres = vi.fn(() => true)
    const migrations = vi.fn(() => false)
    const criticalPlugins = vi.fn(async () => { throw new Error('private plugin setup error') })
    const app = createHttpApp({ version: '0.4.0', readiness: { postgres, migrations, criticalPlugins }, security: {
      authenticatePlatform: () => ({ kind: 'session', id: 'usr_platform', tenantId: null, csrfToken: 'fixture',
        permissions: { tenant: new Set(), workspaces: new Map() } }),
    } })
    const [publicResponse, detailed] = await Promise.all([
      app.fetch(makeRequest('/readyz')), app.fetch(makeRequest('/api/platform/v1/health')),
    ])
    expect(publicResponse.status).toBe(503)
    expect(await publicResponse.json()).toEqual({ status: 'not_ready' })
    expect(detailed.status).toBe(503)
    expect(detailed.headers.get('cache-control')).toBe('no-store')
    expect(await detailed.json()).toEqual({ status: 'not_ready', checks: { postgres: 'ready', migrations: 'not_ready', criticalPlugins: 'not_ready' } })
    expect([postgres, migrations, criticalPlugins].map(check => check.mock.calls.length)).toEqual([1, 1, 1])
  })

  it('runs and documents the same route, including its vld schemas', async () => {
    const { app } = setup()
    const created = await app.fetch(makeRequest('/api/v1/fixtures/item-1', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"label":"Example"}',
    }))
    expect(created.status).toBe(201)
    expect(created.headers.get('x-request-id')).toMatch(/^req_[0-9A-Z]{26}$/)
    expect(await created.json()).toEqual({ id: 'item-1', label: 'Example' })
    const openapi = await app.fetch(makeRequest('/api/v1/openapi.json'))
    expect(openapi.status).toBe(200)
    expect(await openapi.json()).toMatchObject({
      openapi: '3.1.2', info: { title: 'WrongForm API', version: '0.4.0' },
      components: { schemas: { ProblemDetails: problemDetailsSchema.toJSONSchema() } },
      paths: {
        '/healthz': { get: { responses: { 200: { content: { 'application/json': { schema: { properties: { status: { const: 'ok' } } } } } } } } },
        '/readyz': { get: { responses: { 200: expect.any(Object), 503: expect.any(Object) } } },
        '/api/v1/openapi.json': { get: { operationId: 'getOpenApi' } },
        '/api/v1/fixtures/{id}': { post: {
          operationId: 'createFixture', parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
          requestBody: { required: true, content: { 'application/json': { schema: request.toJSONSchema() } } },
          responses: { 201: { content: { 'application/json': { schema: response.toJSONSchema() } } } },
        } },
      },
    })
  })

  it('documents the authentication gate applied before dispatching each operation', async () => {
    const cases = [
      { mode: 'none', anonymous: 204, member: 204, administrator: 204 },
      { mode: 'optional', anonymous: 204, member: 204, administrator: 204 },
      { mode: 'required', anonymous: 401, member: 204, administrator: 401 },
      { mode: 'platform', anonymous: 401, member: 401, administrator: 204 },
    ] as const
    const permissions = { tenant: new Set<string>(), workspaces: new Map<string, ReadonlySet<string>>() }
    const authenticate = vi.fn<NonNullable<HttpSecurityOptions['authenticate']>>(({ request }) =>
      request.headers.get('authorization') === 'Bearer fixture-member'
        ? { kind: 'apiKey', id: 'key_fixture', tenantId: 'tnt_fixture', permissions } : null)
    const authenticatePlatform = vi.fn<NonNullable<HttpSecurityOptions['authenticatePlatform']>>(({ request }) =>
      request.headers.get('cookie') === '__Host-wf_session=fixture-platform'
        ? { kind: 'session', id: 'usr_fixture', tenantId: null, csrfToken: 'fixture', permissions } : null)
    const app = createHttpApp({
      version: '0.4.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { authenticate, authenticatePlatform },
      routes: cases.map(({ mode }): HttpRoute => ({
        path: `/api/v1/fixture-${mode}`, method: 'get', operationId: `fixture_${mode}`, summary: 'Check the fixture gate',
        ...(mode !== 'none' && { authentication: mode }),
        responses: { 204: { description: 'Dispatched' } }, handler: () => new Response(null, { status: 204 }),
      })),
    })
    const openapi = await app.fetch(makeRequest('/api/v1/openapi.json'))
    const { paths } = v.object({ paths: v.record(v.string(), v.unknown()) }).parse(await openapi.json())
    for (const { mode, anonymous, member, administrator } of cases) {
      const path = `/api/v1/fixture-${mode}`
      expect(paths[path]).toMatchObject({ get: { 'x-wrongform-authentication': mode } })
      expect((await app.fetch(makeRequest(path))).status).toBe(anonymous)
      expect((await app.fetch(makeRequest(path, { headers: { authorization: 'Bearer fixture-member' } }))).status).toBe(member)
      expect((await app.fetch(makeRequest(path, { headers: { cookie: '__Host-wf_session=fixture-platform' } }))).status).toBe(administrator)
    }
    expect(authenticate.mock.calls.map(([{ request }]) => new URL(request.url).pathname)).toEqual([
      ...Array<string>(3).fill('/api/v1/fixture-optional'), ...Array<string>(3).fill('/api/v1/fixture-required'),
    ])
    expect(authenticatePlatform.mock.calls.map(([{ request }]) => new URL(request.url).pathname))
      .toEqual(Array<string>(3).fill('/api/v1/fixture-platform'))
  })

  it.each([
    [500, new Error('Private handler failure', { cause: new Error('Private dependency details') }), 'internal.unexpected', 'Internal Server Error'],
    [503, new WfError('db.tenant_target_unavailable', 'Private storage failure', { source: 'Private dependency details' }), 'db.tenant_target_unavailable', 'Service Unavailable'],
  ] as const)('returns a generic problem for an internal failure with status %s', async (status, failure, code, title) => {
    const app = createHttpApp({
      version: '0.4.0',
      readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      routes: [{
        method: 'get', path: '/api/v1/failure', operationId: 'readFailure', summary: 'Synthetic service failure',
        responses: { [status]: { description: title } },
        async handler() { throw failure },
      }],
    })
    const reply = await app.fetch(makeRequest('/api/v1/failure'))
    const requestId = reply.headers.get('x-request-id')
    expect(requestId).toMatch(/^req_[0-9A-Z]{26}$/)
    expect(reply.status).toBe(status)
    expect(reply.headers.get('content-type')).toContain('application/problem+json')
    expect(reply.headers.get('cache-control')).toBe('no-store')
    expect(await reply.json()).toEqual({
      type: 'https://wrongform.dev/errors/' + code, status, title, detail: title, code, requestId,
    })
  })

  it('correlates denied operations and server exceptions without logging request or error details', async () => {
    const warn = vi.fn()
    const error = vi.fn()
    const app = createHttpApp({
      version: '0.4.0', readiness: { postgres: () => false, migrations: () => true, criticalPlugins: () => true },
      failureLogger: { warn, error },
      security: {
        async customDomains(request) {
          if (new URL(request.url).pathname === '/routing-failure') throw new Error('Private routing error')
          return { request }
        },
      },
      routes: [{
        method: 'post', path: '/api/v1/diagnostics/{id}', operationId: 'updateDiagnosticFixture', summary: 'Diagnostic fixture',
        parameters: [{ name: 'id', in: 'path', required: true, schema: v.string() }],
        responses: { 403: { description: 'Denied' }, 500: { description: 'Unexpected failure' } },
        async handler({ request, params }) {
          if (params.id === 'denied') throw new WfError('auth.forbidden', 'Denied fixture')
          if (params.id === 'direct') return new Response(null, { status: 403 })
          throw new Error(await request.text(), { cause: new Error('private cause') })
        },
      }],
    })
    const send = (id: string) => app.fetch(makeRequest(`/api/v1/diagnostics/${id}?private=query`, {
      method: 'POST', headers: { authorization: 'Bearer private-token', 'x-request-id': 'untrusted' }, body: 'private-body',
    }))
    const denied = await send('denied')
    const direct = await send('direct')
    const failed = await send('private-path')
    expect([denied.status, direct.status, failed.status]).toEqual([403, 403, 500])
    expect(warn.mock.calls).toEqual([denied, direct].map(reply => [{
      requestId: reply.headers.get('x-request-id'), operationId: 'updateDiagnosticFixture', status: 403,
    }, 'HTTP access denied']))
    expect(error.mock.calls).toEqual([[{
      requestId: failed.headers.get('x-request-id'), operationId: 'updateDiagnosticFixture', status: 500,
    }, 'HTTP request failed']])
    expect((await app.fetch(makeRequest('/readyz'))).status).toBe(503)
    expect((await app.fetch(makeRequest('/api/v1/no-such-operation'))).status).toBe(404)
    expect(warn).toHaveBeenCalledTimes(2)
    expect(error).toHaveBeenCalledTimes(1)

    const routingFailure = await app.fetch(makeRequest('/routing-failure'))
    expect(routingFailure.status).toBe(500)
    expect(error).toHaveBeenLastCalledWith({
      requestId: routingFailure.headers.get('x-request-id'), operationId: null, status: 500,
    }, 'HTTP request failed')

    warn.mockImplementationOnce(() => { throw new Error('Writer failed') })
    const stillDenied = await send('denied')
    expect(stillDenied.status).toBe(403)
    expect(await stillDenied.json()).toMatchObject({ code: 'auth.forbidden', requestId: stillDenied.headers.get('x-request-id') })
  })

  it('validates route parameters before calling the handler', async () => {
    const { app } = setup()
    const reply = await app.fetch(makeRequest('/api/v1/fixtures/x', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"label":"Example"}',
    }))
    expect(reply.status).toBe(422)
    const problem = problemDetailsSchema.parse(await reply.json())
    expect(problem.issues?.map(issue => issue.path)).toEqual([['id']])
  })

  it('correlates request validation, business-rule and rate-limit refusals using only safe metadata', async () => {
    const warn = vi.fn()
    const error = vi.fn()
    const app = createHttpApp({
      version: '0.4.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      failureLogger: { warn, error },
      rateLimiter: { consume: async () => ({ allowed: false, limit: 1, remaining: 0, resetAfterMs: 2000 }) },
      routes: [{
        ...fixture,
        rateLimit: ({ params }) => params.id === 'rate-test'
          ? { namespace: 'api', subject: 'internal-fixture', limit: 1, windowMs: 2000 } : null,
        handler(event) {
          if (event.params.id === 'quota') return jsonResponse({ code: 'quota.forms' }, 402)
          if (event.params.id === 'stale') throw new WfError('conflict.stale', 'The saved revision changed')
          return fixture.handler(event)
        },
      }],
    })
    const send = (id: string, type = 'application/json', body = '{"label":"fixture data"}') =>
      app.fetch(makeRequest(`/api/v1/fixtures/${id}?page=1`, {
        method: 'POST', headers: { 'content-type': type, 'x-request-id': 'client-fixture' }, body,
      }))
    const accepted = await send('ok')
    const stale = await send('stale')
    expect([accepted.status, stale.status]).toEqual([201, 409])
    expect(warn).not.toHaveBeenCalled()
    const results = [
      [await send('ok', 'application/json', '{"label":"unfinished fixture"'), 400, 'HTTP request rejected'],
      [await send('ok', 'application/json', JSON.stringify({ label: 'x'.repeat(1024) })), 413, 'HTTP request rejected'],
      [await send('ok', 'text/plain'), 415, 'HTTP request rejected'],
      [await send('x'), 422, 'HTTP request rejected'],
      [await send('quota'), 402, 'HTTP business rule refused'],
      [await send('rate-test'), 429, 'HTTP request rate limited'],
    ] as const
    for (const [result, status] of results) expect(result.status).toBe(status)
    expect(results[5][0].headers.get('retry-after')).toBe('2')
    expect(warn.mock.calls).toEqual(results.map(([result, status, message]) => [{
      requestId: result.headers.get('x-request-id'), operationId: 'createFixture', status,
    }, message]))
    expect(error).not.toHaveBeenCalled()

    warn.mockImplementationOnce(() => { throw new Error('Writer failed') })
    const limited = await send('rate-test')
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBe('2')
    expect(await limited.json()).toMatchObject({ code: 'rate_limited', requestId: limited.headers.get('x-request-id') })
  })

  it('rejects invalid UTF-8 in bounded JSON without substituting characters', async () => {
    const { app } = setup()
    const reply = await app.fetch(makeRequest('/api/v1/fixtures/item-1', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: Buffer.concat([Buffer.from('{"label":"'), Buffer.from([0xc3]), Buffer.from('"}')]),
    }))
    expect(reply.status).toBe(400)
    expect(await reply.json()).toMatchObject({ code: 'http.invalid_json' })
  })

  it('preserves split UTF-8 characters and the existing JSON byte limit', async () => {
    const { app } = setup()
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Buffer.from('\uFEFF{"label":"'))
        const label = Buffer.from('İstanbul')
        controller.enqueue(label.subarray(0, 1))
        controller.enqueue(label.subarray(1))
        controller.enqueue(Buffer.from('"}'))
        controller.close()
      },
    })
    const headers = { 'content-type': 'application/json' }
    const init = { method: 'POST', headers, body, duplex: 'half' } as const
    const accepted = await app.fetch(makeRequest('/api/v1/fixtures/item-1', init))
    expect(accepted.status).toBe(201)
    expect(await accepted.json()).toEqual({ id: 'item-1', label: 'İstanbul' })

    const oversized = await app.fetch(makeRequest('/api/v1/fixtures/item-1', {
      method: 'POST', headers, body: JSON.stringify({ label: 'İ'.repeat(512) }),
    }))
    expect(oversized.status).toBe(413)
    expect(await oversized.json()).toMatchObject({ code: 'http.body_too_large' })
  })

  it('validates encoded scalar query parameters before dispatch', async () => {
    const handler = vi.fn(({ request }: { request: Request }) => jsonResponse({ label: new URL(request.url).searchParams.get('label') }))
    const app = createHttpApp({ version: '0.4.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true }, routes: [{
      method: 'get', path: '/api/v1/labels', operationId: 'findLabels', summary: 'Read a label',
      parameters: [{ in: 'query', name: 'label', required: false, schema: v.string().min(1) }],
      responses: { 200: { description: 'Label selection' } }, handler,
    }] })
    const valid = await app.fetch(makeRequest('/api/v1/labels?%6cabel=%C4%B0%C5%9F+%2B+%2525', { headers: { label: 'header-value' } }))
    expect(await valid.json()).toEqual({ label: 'İş + %25' })

    for (const query of ['label=sample-%', 'label=sample-%FF', 'label=sample-%C4', 'lab%C4el=sample']) {
      const rejected = await app.fetch(makeRequest('/api/v1/labels?' + query))
      expect(rejected.status).toBe(422)
      const body = await rejected.text()
      expect(problemDetailsSchema.parse(JSON.parse(body))).toMatchObject({
        code: 'validation.failed', issues: [{ path: ['query'], code: 'invalid_encoding' }],
      })
      expect(body).not.toContain('sample')
    }

    const duplicate = await app.fetch(makeRequest('/api/v1/labels?label=first-value&%6cabel=second-value'))
    expect(duplicate.status).toBe(422)
    const body = await duplicate.text()
    expect(problemDetailsSchema.parse(JSON.parse(body))).toMatchObject({
      code: 'validation.failed', issues: [{ path: ['label'], code: 'duplicate_parameter' }],
    })
    expect(body).not.toContain('first-value')
    expect(body).not.toContain('second-value')
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('validates JSON field types and enforces the default body limit', async () => {
    const body = v.strictObject({ enabled: v.boolean(), quantity: v.number() })
    const handler = vi.fn((_event: unknown, value: v.infer<typeof body>) => jsonResponse(value))
    const route = jsonBodyRoute({
      method: 'post', path: '/api/v1/typed-fixture', operationId: 'createTypedFixture', summary: 'Create a typed fixture',
      body, responses: { 200: { description: 'Typed fixture', schema: body } },
    }, handler)
    const app = createHttpApp({
      version: '0.4.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true }, routes: [route],
    })
    const submit = (value: unknown) => app.fetch(makeRequest('/api/v1/typed-fixture', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value),
    }))
    const valid = { enabled: false, quantity: 0 }
    const accepted = await submit(valid)
    expect(accepted.status).toBe(200)
    expect(await accepted.json()).toEqual(valid)
    for (const [field, value] of [['enabled', 'false'], ['quantity', '0']] as const) {
      const rejected = await submit({ ...valid, [field]: value })
      expect(rejected.status).toBe(422)
      expect(await rejected.json()).toMatchObject({ code: 'validation.failed', issues: [{ path: [field] }] })
    }
    const unknownField = await submit({ ...valid, format: 'sample' })
    expect(unknownField.status).toBe(422)
    const encoded = JSON.stringify(valid).padEnd(1_048_576)
    const headers = { 'content-type': 'application/json' }
    const atLimit = await app.fetch(makeRequest('/api/v1/typed-fixture', { method: 'POST', headers, body: encoded }))
    expect(atLimit.status).toBe(200)
    expect(await atLimit.json()).toEqual(valid)

    const chunks = [Buffer.from(encoded), Buffer.from(' ')]
    const cancel = vi.fn()
    const oversizedBody = new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = chunks.shift()
        if (chunk) controller.enqueue(chunk)
        else controller.close()
      },
      cancel,
    }, { highWaterMark: 0 })
    const init = { method: 'POST', headers, body: oversizedBody, duplex: 'half' } as const
    const oversized = await app.fetch(makeRequest('/api/v1/typed-fixture', init))
    expect(oversized.status).toBe(413)
    expect(await oversized.json()).toMatchObject({ code: 'http.body_too_large' })
    expect(cancel).toHaveBeenCalledOnce()
    expect(handler).toHaveBeenCalledTimes(2)

    const listener = await startHttpListener({ app, hostname: '127.0.0.1', port: 0 })
    try {
      const url = `http://127.0.0.1:${listener.address.port}/api/v1/typed-fixture`
      const rejected = await fetch(url, { method: 'POST', headers, body: encoded + ' ' })
      expect(rejected.status).toBe(413)
      expect(await rejected.json()).toMatchObject({ code: 'http.body_too_large' })
      const next = await fetch(url, { method: 'POST', headers, body: JSON.stringify(valid) })
      expect(next.status).toBe(200)
      expect(await next.json()).toEqual(valid)
    } finally { await listener.stop() }
  })

  it.each([
    ['/api/v1/fixtures/item-1', 'POST', '{', 'application/json', 400, 'http.invalid_json'],
    ['/api/v1/fixtures/item-1', 'POST', '{}', 'text/plain', 415, 'http.unsupported_media_type'],
    ['/api/v1/fixtures/item-1', 'POST', '{"label":""}', 'application/vnd.wrongform+json', 422, 'validation.failed'],
    ['/api/v1/missing', 'GET', undefined, undefined, 404, 'http.not_found'],
    ['/api/v1/unhandled', 'GET', undefined, undefined, 500, 'internal.failed'],
  ] as const)('normalizes HTTP failures for %s', async (path, method, body, mediaType, status, code) => {
    const { app } = setup()
    const headers = { 'x-request-id': 'external-request-id', ...(mediaType && { 'content-type': mediaType }) }
    const reply = await app.fetch(makeRequest(path, { method, headers, ...(body !== undefined && { body }) }))
    expect(reply.status).toBe(status)
    expect(reply.headers.get('content-type')).toContain('application/problem+json')
    expect(reply.headers.get('x-request-id')).toMatch(/^req_[0-9A-Z]{26}$/)
    expect(reply.headers.get('cache-control')).toBe('no-store')
    const raw: unknown = await reply.json()
    const problem = problemDetailsSchema.parse(raw)
    expect(problem).toMatchObject({ code, status, requestId: reply.headers.get('x-request-id') })
    if (status === 422) expect(problem.issues?.map(issue => issue.path)).toEqual([['label']])
    if (status === 500) expect(problem.detail).toBe('Internal Server Error')
  })
})
