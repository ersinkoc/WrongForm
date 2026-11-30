import { RequestContextStore, WfError } from '@wrongform/kernel'
import type { RateLimiter } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { createHttpApp } from './app.js'
import type { HttpRoute } from './route.js'

const readiness = { postgres: () => true, migrations: () => true, criticalPlugins: () => true }

test('selects the rule in verified scope and sends quota headers on success and errors', async () => {
  const requests = new RequestContextStore()
  const consume = vi.fn<RateLimiter['consume']>().mockResolvedValueOnce({ allowed: true, limit: 2, remaining: 1, resetAfterMs: 15_100 })
    .mockResolvedValueOnce({ allowed: true, limit: 2, remaining: 0, resetAfterMs: 14_000 })
    .mockResolvedValueOnce({ allowed: false, limit: 2, remaining: 0, resetAfterMs: 13_500 })
  const handler = vi.fn(() => Response.json({ ok: true }))
    .mockImplementationOnce(() => Response.json({ ok: true }))
    .mockImplementationOnce(() => { throw new WfError('internal.failed', 'Private') })
  const route = {
    method: 'get', path: '/private', operationId: 'getPrivate', summary: 'Private resource',
    authentication: 'required', responses: { 200: { description: 'Reached' } }, handler,
    rateLimit(_request, scope) {
      expect(requests.require()).toBe(scope)
      expect(scope.tenantId).toBe('tenant_fixture')
      if (scope.actor?.kind !== 'apiKey') throw new Error('Expected a verified API key')
      return { namespace: 'api', subject: scope.actor.id, limit: 2, windowMs: 60_000 }
    },
  } satisfies HttpRoute
  expect(() => createHttpApp({ version: '1.0.0', readiness, routes: [route] })).toThrow()
  const app = createHttpApp({
    version: '1.0.0', readiness, routes: [route], rateLimiter: { consume },
    security: {
      requests,
      authenticate: () => ({
        kind: 'apiKey', id: 'key_fixture', tenantId: 'tenant_fixture', permissions: { tenant: new Set(), workspaces: new Map() },
      }),
    },
  })
  for (const [status, remaining, reset] of [[200, '1', '16'], [500, '0', '14'], [429, '0', '14']] as const) {
    const response = await app.fetch(new Request('http://wrongform.test/private', { headers: { 'X-API-Key': 'untrusted' } }))
    expect(response.status).toBe(status)
    expect(response.headers.get('ratelimit-limit')).toBe('2')
    expect(response.headers.get('ratelimit-remaining')).toBe(remaining)
    expect(response.headers.get('ratelimit-reset')).toBe(reset)
    if (status === 429) {
      expect(response.headers.get('retry-after')).toBe(reset)
      expect(await response.json()).toMatchObject({ code: 'rate_limited' })
    }
  }
  expect(handler).toHaveBeenCalledTimes(2)
  expect(consume.mock.calls).toEqual(Array.from({ length: 3 }, () => [{ namespace: 'api', subject: 'key_fixture', limit: 2, windowMs: 60_000 }]))
})
