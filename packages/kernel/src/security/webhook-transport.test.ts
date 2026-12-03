import type { RequestTransport } from '@oxog/requestkit'
import { expect, test, vi } from 'vitest'
import { createWebhookTransport } from './webhook-transport.js'

const endpoint = 'https://receiver.example.test/events?source=wrongform'
const publicAddress = { address: '1.1.1.1', family: 4 }
const input = {
  webhookId: 'whk_' + '1'.repeat(26), deliveryId: 'dlv_' + '2'.repeat(26),
  eventType: 'form.published', timestamp: '1773663300', signature: 'v1=' + 'a'.repeat(64),
  body: '{"type":"form.published"}',
}

test('posts the JSON delivery with fixed headers to a pinned public address and discards the response', async () => {
  const cancelled = vi.fn()
  const response = new ReadableStream<Uint8Array>({ cancel: cancelled })
  const send = vi.fn<(request: Request) => Promise<Response>>(async () => new Response(response, { status: 201 }))
  const connect = vi.fn<(_address: typeof publicAddress) => RequestTransport>(() => send)
  const lookup = vi.fn(async () => [publicAddress])
  const transport = createWebhookTransport({ lookup, connect })
  const outcome = await transport.post(endpoint, input)
  expect(outcome).toEqual({ status: 201, elapsedMs: expect.any(Number) })
  expect(outcome.elapsedMs).toBeGreaterThanOrEqual(0)
  expect(lookup).toHaveBeenCalledExactlyOnceWith('receiver.example.test')
  expect(connect).toHaveBeenCalledExactlyOnceWith(publicAddress)
  const request = send.mock.calls[0]?.[0] ?? expect.unreachable('Missing outbound request')
  expect(request.url).toBe(endpoint)
  expect(request.method).toBe('POST')
  expect(request.headers.get('content-type')).toBe('application/json')
  expect(request.headers.get('wf-webhook-id')).toBe(input.webhookId)
  expect(request.headers.get('wf-delivery-id')).toBe(input.deliveryId)
  expect(request.headers.get('wf-event')).toBe(input.eventType)
  expect(request.headers.get('wf-timestamp')).toBe(input.timestamp)
  expect(request.headers.get('wf-signature')).toBe(input.signature)
  expect(await request.text()).toBe(input.body)
  expect(cancelled).toHaveBeenCalledTimes(1)
})

test('rejects invalid endpoints and invalid delivery metadata before resolving the hostname', async () => {
  const lookup = vi.fn(async () => [publicAddress])
  const transport = createWebhookTransport({ lookup })
  for (const address of ['http://receiver.example.test', 'https://name:password@receiver.example.test', 'https://receiver.example.test/#']) {
    await expect(transport.post(address, input)).rejects.toMatchObject({ code: 'validation.webhook_endpoint' })
  }
  await expect(transport.post(endpoint, { ...input, signature: 'malformed' })).rejects.toMatchObject({ code: 'validation.webhook_delivery' })
  await expect(transport.post(endpoint, { ...input, body: '界'.repeat(350_000) })).rejects.toMatchObject({ code: 'validation.webhook_delivery' })
  expect(lookup).not.toHaveBeenCalled()
})

test('rejects DNS answers containing private addresses and leaves redirects unfollowed', async () => {
  const send = vi.fn(async () => new Response(null, { status: 307, headers: { Location: 'https://other.example.test/receive' } }))
  const connect = vi.fn<(_address: typeof publicAddress) => RequestTransport>(() => send)
  const lookup = vi.fn(async (): Promise<(typeof publicAddress)[]> => [publicAddress])
    .mockResolvedValueOnce([publicAddress, { address: '192.168.10.1', family: 4 }])
  const transport = createWebhookTransport({ lookup, connect })
  await expect(transport.post(endpoint, input)).rejects.toMatchObject({ code: 'network.address_denied' })
  expect(connect).not.toHaveBeenCalled()
  await expect(transport.post(endpoint, input)).rejects.toMatchObject({ code: 'network.redirect_denied' })
  expect(send).toHaveBeenCalledTimes(1)
  expect(lookup.mock.calls).toEqual([['receiver.example.test'], ['receiver.example.test']])
})
