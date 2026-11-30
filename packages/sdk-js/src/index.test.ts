import { expect, test, vi } from 'vitest'
import { createWrongformClient, csrfFromCookie } from './index.js'

test('only reads a unique CSRF cookie and sends the current value on each write', async () => {
  const first = 'A'.repeat(43)
  const second = 'B'.repeat(43)
  expect(csrfFromCookie(`theme=light; wf_csrf=${first}`)).toBe(first)
  expect(csrfFromCookie(`wf_csrf=${first}; wf_csrf=${second}`)).toBeUndefined()
  expect(csrfFromCookie('wf_csrf=%20')).toBeUndefined()
  let current = first
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 204 }))
  const client = createWrongformClient({ fetch, csrfToken: () => current })
  await client.selectTenant('tnt_fixture')
  current = second
  await client.logout()
  expect(fetch.mock.calls.map(([path, init]) => [path, new Headers(init?.headers).get('x-wf-csrf'), init?.credentials, init?.redirect]))
    .toEqual([['/api/v1/session/switch-tenant', first, 'same-origin', 'error'], ['/api/v1/auth/logout', second, 'same-origin', 'error']])
})

test('reports server problem codes and rejects incomplete successful responses', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json({ code: 'tenant.suspended', requestId: 'req_fixture' }, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ activeTenantId: null }))
  const client = createWrongformClient({ fetch })
  await expect(client.profile()).rejects.toMatchObject({ status: 403, code: 'tenant.suspended', requestId: 'req_fixture' })
  await expect(client.profile()).rejects.toMatchObject({ status: 200, code: 'http.invalid_response' })
})
