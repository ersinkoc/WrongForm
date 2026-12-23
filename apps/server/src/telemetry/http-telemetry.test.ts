import { once } from 'node:events'
import { createServer } from 'node:http'
import { v } from '@oxog/vld'
import { expect, test, vi } from 'vitest'
import { createHttpApp } from '../http/app.js'
import { createHttpTelemetry } from './http-telemetry.js'

async function collector(status = 200) {
  const posts: { path: string | undefined; type: string | undefined; body: unknown }[] = []
  const server = createServer((request, response) => {
    let body = ''
    request.setEncoding('utf8')
    request.on('data', (chunk: string) => { body += chunk })
    request.on('end', () => {
      posts.push({ path: request.url, type: request.headers['content-type'], body: JSON.parse(body) as unknown })
      response.writeHead(status, { Location: '/unexpected' }).end()
    })
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing collector TCP address')
  return { server, posts, url: `http://127.0.0.1:${address.port}/collector/v1/traces` }
}

const readiness = { postgres: () => true, migrations: () => true, criticalPlugins: () => true }
const method = { key: 'http.request.method', value: { stringValue: 'GET' } }
const route = { key: 'http.route', value: { stringValue: '/example/{id}' } }
const code = { key: 'http.response.status_code', value: { intValue: '503' } }
const error = { key: 'error.type', value: { stringValue: '503' } }

test('exports matched route spans and a duration histogram on shutdown', async () => {
  const { server, posts, url } = await collector()
  try {
    const telemetry = createHttpTelemetry(url, '1.2.3', vi.fn())
    const app = createHttpApp({ version: '1.2.3', readiness, telemetry, routes: [{
      method: 'get', path: '/example/{id}', operationId: 'getExample', summary: 'Example',
      parameters: [{ name: 'id', in: 'path', required: true, schema: v.string() }],
      responses: { 503: { description: 'Unavailable' } },
      handler: () => new Response(null, { status: 503 }),
    }] })
    try {
      for (let index = 0; index < 2; index++) {
        const request = new Request(`http://wrongform.test/example/private-id-${index}?token=private-query`,
          { headers: { authorization: 'Bearer fixture-secret', cookie: '__Host-wf_session=fixture-session' } })
        expect((await app.fetch(request)).status).toBe(503)
      }
      expect((await app.fetch(new Request('http://wrongform.test/private-unmatched-path', { method: 'CUSTOM' }))).status).toBe(404)
    } finally { await telemetry.stop() }

    expect(posts).toHaveLength(2)
    expect(posts.every(post => post.type === 'application/json')).toBe(true)
    const span = { name: 'wf.http.getExample', traceId: expect.stringMatching(/^[\da-f]{32}$/u),
      spanId: expect.stringMatching(/^[\da-f]{16}$/u), startTimeUnixNano: expect.stringMatching(/^\d{19}$/u),
      endTimeUnixNano: expect.stringMatching(/^\d{19}$/u), kind: 2, attributes: [method, code, route, error], status: { code: 2 } }
    const traces = posts.find(post => post.path === '/collector/v1/traces')
    expect(traces?.body).toMatchObject({ resourceSpans: [{
      resource: { attributes: expect.arrayContaining([{ key: 'service.name', value: { stringValue: 'wrongform' } }]) },
      scopeSpans: [{ spans: [span, span, {
        name: 'wf.http.unmatched', status: { code: 0 }, attributes: [
          { key: 'http.request.method', value: { stringValue: '_OTHER' } },
          { key: 'http.response.status_code', value: { intValue: '404' } },
        ],
      }] }],
    }] })
    const metric = posts.find(post => post.path === '/collector/v1/metrics')
    expect(metric?.body).toMatchObject({ resourceMetrics: [{
      scopeMetrics: [{ metrics: [{ name: 'http.server.request.duration', unit: 's',
        histogram: { aggregationTemporality: 1, dataPoints: [
          { attributes: [method, code, route, error], count: '2', sum: expect.any(Number) },
          { count: '1' },
        ] },
      }] }],
    }] })
    for (const secret of ['private-id', 'private-query', 'fixture-secret', 'fixture-session', 'private-unmatched-path']) {
      expect(JSON.stringify(posts)).not.toContain(secret)
    }
  } finally { await server[Symbol.asyncDispose]() }
})

test('keeps the HTTP response independent of an unavailable collector and skips redirects', async () => {
  const { server, posts, url } = await collector(307)
  try {
    const report = vi.fn()
    const telemetry = createHttpTelemetry(url, '1.2.3', report)
    const app = createHttpApp({ version: '1.2.3', readiness, telemetry })
    try {
      expect((await app.fetch(new Request('http://wrongform.test/healthz'))).status).toBe(200)
      await vi.waitFor(() => expect(report).toHaveBeenCalledOnce(), { timeout: 4_000 })
      expect((await app.fetch(new Request('http://wrongform.test/healthz'))).status).toBe(200)
    } finally { await telemetry.stop() }
    expect(posts).toHaveLength(4)
    expect(posts.every(post => post.path !== '/unexpected')).toBe(true)
    expect(report).toHaveBeenCalledTimes(2)
  } finally { await server[Symbol.asyncDispose]() }
})

test('exports rejected submissions as an aggregate count without respondent attributes', async () => {
  const { server, posts, url } = await collector()
  try {
    const telemetry = createHttpTelemetry(url, '1.2.3', vi.fn())
    telemetry.rejectSubmissionSpam()
    telemetry.rejectSubmissionSpam()
    await telemetry.stop()
    expect(posts).toHaveLength(1)
    expect(posts[0]).toMatchObject({ path: '/collector/v1/metrics', body: { resourceMetrics: [{
      scopeMetrics: [{ metrics: [{ name: 'submission.rejected_spam',
        sum: { aggregationTemporality: 1, isMonotonic: true, dataPoints: [{
          startTimeUnixNano: expect.any(String), timeUnixNano: expect.any(String), asInt: '2',
        }] },
      }] }],
    }] } })
    expect(JSON.stringify(posts)).not.toContain('tenant.id')
  } finally { await server[Symbol.asyncDispose]() }
})
