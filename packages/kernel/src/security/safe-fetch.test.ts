import { once } from 'node:events'
import { createServer } from 'node:http'
import type { RequestTransport } from '@oxog/requestkit'
import { expect, test, vi } from 'vitest'
import { createPublicAddressPolicy } from './address-policy.js'
import { createPinnedTransport } from './pinned-transport.js'
import { createSafeFetch } from './safe-fetch.js'

const first = 'https://api.example.test/start'
const next = 'https://other.example.test/final'
const address = { address: '1.1.1.1', family: 4 }

test('classifies public and nonpublic addresses without network access', () => {
  const allowed = createPublicAddressPolicy()
  expect(allowed(address)).toBe(true)
  expect(allowed({ address: '2606:4700::1111', family: 6 })).toBe(true)
  for (const value of ['127.0.0.1', '10.0.0.1', '100.64.1.1', '169.254.169.254', '172.16.0.1', '192.168.0.1', '198.18.0.1']) {
    expect(allowed({ address: value, family: 4 })).toBe(false)
  }
  for (const value of ['::1', 'fc00::1', 'fe80::1', '2001:db8::1', '::ffff:127.0.0.1']) {
    expect(allowed({ address: value, family: 6 })).toBe(false)
  }
  expect(allowed({ address: 'invalid', family: 4 })).toBe(false)
  expect(allowed({ address: address.address, family: 6 })).toBe(false)
})

test('revalidates an allowed redirect, passes the selected address and drops headers across origins', async () => {
  const lookup = vi.fn(async () => [address])
  const transport = vi.fn<(request: Request) => Promise<Response>>()
    .mockResolvedValueOnce(new Response('redirect', { status: 302, headers: { location: next } }))
    .mockResolvedValueOnce(new Response('received'))
  const connect = vi.fn<(_target: typeof address) => RequestTransport>(() => transport)
  const fetch = createSafeFetch(['*.example.test'], { lookup, connect })
  const response = await fetch(first, { method: 'POST', body: 'body', headers: { authorization: 'credential', 'x-extra': 'caller' } })
  expect(await response.text()).toBe('received')
  expect(response).toMatchObject({ url: next, redirected: true })
  expect(lookup.mock.calls).toEqual([['api.example.test'], ['other.example.test']])
  expect(connect).toHaveBeenNthCalledWith(1, address)
  expect(connect).toHaveBeenNthCalledWith(2, address)
  expect(transport.mock.calls[1]?.[0]).toMatchObject({ method: 'GET', body: null, redirect: 'manual' })
  expect(transport.mock.calls[1]?.[0].headers.has('authorization')).toBe(false)
  expect(transport.mock.calls[1]?.[0].headers.has('x-extra')).toBe(false)
})

test('requires approval and public addresses before selecting a transport', async () => {
  const lookup = vi.fn(async () => [address, { address: '10.0.0.1', family: 4 }])
  const connect = vi.fn<(_target: typeof address) => RequestTransport>()
  const fetch = createSafeFetch(['*.example.test'], { lookup, connect })
  await expect(fetch('https://example.test')).rejects.toMatchObject({ code: 'network.host_denied' })
  expect(lookup).not.toHaveBeenCalled()
  await expect(fetch(first)).rejects.toMatchObject({ code: 'network.address_denied' })
  expect(connect).not.toHaveBeenCalled()
})

test('supports manual redirects and stops at the redirect limit', async () => {
  const transport = vi.fn(async () => new Response(null, { status: 307, headers: { location: '/start' } }))
  const fetch = createSafeFetch(['api.example.test'], { lookup: async () => [address], connect: () => transport })
  expect((await fetch(first, { redirect: 'manual' })).status).toBe(307)
  await expect(fetch(first, { redirect: 'error' })).rejects.toMatchObject({ code: 'network.redirect_denied' })
  await expect(fetch(first)).rejects.toMatchObject({ code: 'network.redirect_limit' })
  expect(transport).toHaveBeenCalledTimes(8)
})

test('counts received bytes and includes DNS in the request deadline', async () => {
  const fetch = createSafeFetch(['api.example.test'], { maximumBytes: 4, lookup: async () => [address],
    connect: () => async () => new Response('12345') })
  await expect(fetch(first)).rejects.toMatchObject({ code: 'network.response_too_large' })
  const pending = createSafeFetch(['api.example.test'], { lookup: () => new Promise(() => {}) })
  const keepAlive = setTimeout(() => {}, 50)
  try { await expect(pending(first, { timeoutMs: 5 })).rejects.toMatchObject({ code: 'network.timeout' }) }
  finally { clearTimeout(keepAlive) }
})

test('the transport connects to a fixed local fixture while carrying the original HTTP hostname', async () => {
  const server = createServer((request, response) => { response.end(request.headers.host) })
  const listening = once(server, 'listening')
  server.listen(0, '127.0.0.1')
  await listening
  try {
    const listener = server.address()
    if (!listener || typeof listener === 'string') expect.unreachable('Missing fixture listener')
    const transport = createPinnedTransport({ address: '127.0.0.1', family: 4 })
    const response = await transport(new Request(`http://service.example.test:${listener.port}/health`))
    expect(await response.text()).toBe(`service.example.test:${listener.port}`)
  } finally { await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() }) }
})

test('checks the resolved addresses at each hop before opening the next connection', async () => {
  const lookup = vi.fn<(_hostname: string) => Promise<readonly typeof address[]>>()
    .mockResolvedValueOnce([address]).mockResolvedValueOnce([{ address: '192.168.0.1', family: 4 }])
  const redirect = vi.fn(async () => new Response(null, { status: 303, headers: { location: next } }))
  const connect = vi.fn(() => redirect)
  const fetch = createSafeFetch(['*.example.test'], { lookup, connect })
  await expect(fetch(first)).rejects.toMatchObject({ code: 'network.address_denied' })
  expect(lookup).toHaveBeenCalledTimes(2)
  expect(connect).toHaveBeenCalledTimes(1)
})

test('fails closed for invalid URL, timeout, request and cancelled callers', async () => {
  const lookup = vi.fn(async () => [address])
  const fetch = createSafeFetch(['api.example.test'], { lookup })
  const abort = new AbortController()
  abort.abort()
  await expect(fetch(first, { signal: abort.signal })).rejects.toMatchObject({ code: 'network.cancelled' })
  await expect(fetch(first, { timeoutMs: 0 })).rejects.toMatchObject({ code: 'network.invalid_timeout' })
  await expect(fetch(first, { body: 'invalid for GET' })).rejects.toMatchObject({ code: 'network.invalid_request' })
  await expect(fetch('file:///fixture')).rejects.toMatchObject({ code: 'network.invalid_url' })
  expect(lookup).not.toHaveBeenCalled()
})
