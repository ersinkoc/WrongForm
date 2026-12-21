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
  const response = await fetch(first, { redirect: 'follow', method: 'POST', body: 'body', headers: { authorization: 'credential', 'x-extra': 'caller' } })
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

test('rejects redirects by default before resolving the next destination', async () => {
  const lookup = vi.fn(async () => [address])
  const transport = vi.fn(async () => new Response(null, { status: 307, headers: { location: next } }))
  const fetch = createSafeFetch(['*.example.test'], { lookup, connect: () => transport })

  await expect(fetch(first)).rejects.toMatchObject({ code: 'network.redirect_denied' })
  expect(lookup.mock.calls).toEqual([['api.example.test']])
  expect(transport).toHaveBeenCalledTimes(1)
})

test('supports manual redirects and stops at the explicit follow limit', async () => {
  const transport = vi.fn(async () => new Response(null, { status: 307, headers: { location: '/start' } }))
  const fetch = createSafeFetch(['api.example.test'], { lookup: async () => [address], connect: () => transport })
  expect((await fetch(first, { redirect: 'manual' })).status).toBe(307)
  await expect(fetch(first, { redirect: 'error' })).rejects.toMatchObject({ code: 'network.redirect_denied' })
  await expect(fetch(first, { redirect: 'follow' })).rejects.toMatchObject({ code: 'network.redirect_limit' })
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
  await expect(fetch(first, { redirect: 'follow' })).rejects.toMatchObject({ code: 'network.address_denied' })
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

function streamFixture(options: { readonly headers?: Readonly<Record<string, string>>; readonly maximumBytes?: number } = {}) {
  const cancel = vi.fn()
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined
  const source = new ReadableStream<Uint8Array>({ start: value => { controller = value }, cancel })
  if (!controller) throw new Error('Missing stream controller')
  const fetch = createSafeFetch(['api.example.test'], {
    ...(options.maximumBytes !== undefined && { maximumBytes: options.maximumBytes }),
    lookup: async () => [address],
    connect: () => async () => new Response(source, options.headers ? { headers: options.headers } : undefined),
  })
  return { fetch, controller, source, cancel }
}

test('reads streaming bytes before EOF while the default waits for the full body', async () => {
  const streamed = streamFixture({ headers: { 'Content-Type': 'text/event-stream' } })
  const response = await streamed.fetch(first, { stream: true })
  expect(response).toMatchObject({ url: first, redirected: false })
  expect(response.headers.get('content-type')).toBe('text/event-stream')
  const reader = response.body?.getReader() ?? expect.unreachable('Expected a stream')
  const source = streamed.controller
  const encode = new TextEncoder()
  source.enqueue(encode.encode('first'))
  await expect(reader.read()).resolves.toEqual({ done: false, value: encode.encode('first') })
  source.enqueue(encode.encode('second'))
  source.close()
  await expect(reader.read()).resolves.toEqual({ done: false, value: encode.encode('second') })
  await expect(reader.read()).resolves.toMatchObject({ done: true })
  expect(streamed.source.locked).toBe(false)
  expect(streamed.cancel).not.toHaveBeenCalled()

  const buffered = streamFixture()
  const resolved = vi.fn()
  const bufferedResult = buffered.fetch(first).then(result => { resolved(); return result })
  const bufferedSource = buffered.controller
  bufferedSource.enqueue(encode.encode('buffered'))
  await new Promise<void>(resolve => setImmediate(resolve))
  expect(resolved).not.toHaveBeenCalled()
  bufferedSource.close()
  expect(await (await bufferedResult).text()).toBe('buffered')
})

test('applies declared and received size limits to streaming responses', async () => {
  const oversized = streamFixture({ headers: { 'Content-Length': '5' }, maximumBytes: 4 })
  await expect(oversized.fetch(first, { stream: true })).rejects.toMatchObject({ code: 'network.response_too_large' })
  expect(oversized.cancel).toHaveBeenCalledOnce()

  const received = streamFixture({ maximumBytes: 4 })
  const response = await received.fetch(first, { stream: true })
  const reader = response.body?.getReader() ?? expect.unreachable('Expected a stream')
  const source = received.controller
  source.enqueue(Uint8Array.of(1, 2, 3))
  await expect(reader.read()).resolves.toEqual({ done: false, value: Uint8Array.of(1, 2, 3) })
  source.enqueue(Uint8Array.of(4, 5))
  await expect(reader.read()).rejects.toMatchObject({ code: 'network.response_too_large' })
  expect(received.cancel).toHaveBeenCalledOnce()
  expect(received.source.locked).toBe(false)
})

test('cancels the source for caller abort, reader cancellation and an unread body deadline', async () => {
  const aborted = streamFixture()
  const controller = new AbortController()
  const response = await aborted.fetch(first, { stream: true, signal: controller.signal })
  const reader = response.body?.getReader() ?? expect.unreachable('Expected a stream')
  const reading = expect(reader.read()).rejects.toMatchObject({ code: 'network.cancelled' })
  controller.abort(new Error('Caller details'))
  await reading
  expect(aborted.cancel).toHaveBeenCalledOnce()
  expect(aborted.source.locked).toBe(false)

  const cancelled = streamFixture()
  await (await cancelled.fetch(first, { stream: true })).body?.cancel()
  expect(cancelled.cancel).toHaveBeenCalledOnce()
  expect(cancelled.source.locked).toBe(false)

  const slow = streamFixture()
  const idle = await slow.fetch(first, { stream: true, timeoutMs: 30 })
  await vi.waitFor(() => expect(slow.cancel).toHaveBeenCalledOnce(), { timeout: 1_000 })
  await expect(idle.text()).rejects.toMatchObject({ code: 'network.timeout' })
  expect(slow.source.locked).toBe(false)
})

test('masks transport errors while reading the stream', async () => {
  const fixture = streamFixture()
  const response = await fixture.fetch(first, { stream: true })
  const source = fixture.controller
  source.error(new Error('Upstream body details'))
  await expect(response.text()).rejects.toMatchObject({
    code: 'network.request_failed', message: 'The network request failed',
  })
  expect(fixture.source.locked).toBe(false)
})

test('approves every host for the public egress sentinel under the same address policy', async () => {
  const lookup = vi.fn(async () => [address])
  const transport = vi.fn<(request: Request) => Promise<Response>>(async () => new Response('egress'))
  const connect = vi.fn<(_target: typeof address) => RequestTransport>(() => transport)
  const fetch = createSafeFetch(['*'], { lookup, connect })
  const response = await fetch('https://timestamp-authority.example.test/stamp', { method: 'POST', body: new Uint8Array([1, 2, 3]) })
  expect(await response.text()).toBe('egress')
  expect(lookup.mock.calls).toEqual([['timestamp-authority.example.test']])
  const denied = createSafeFetch([], { lookup, connect })
  await expect(denied('https://timestamp-authority.example.test/stamp')).rejects.toMatchObject({ code: 'network.host_denied' })
})
