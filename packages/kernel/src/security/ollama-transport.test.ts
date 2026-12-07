import type { RequestTransport } from '@oxog/requestkit'
import { expect, test, vi } from 'vitest'
import { createOllamaTransport, ollamaConfiguration } from './ollama-transport.js'

const address = { address: '10.40.0.5', family: 4 }
const config = { origin: 'https://ollama.example.test', address: address.address, cloudDisabled: true as const }

test('makes only the pinned Ollama API requests with the expected HTTP methods', async () => {
  const request = vi.fn<RequestTransport>(async () => Response.json({}))
  const connect = vi.fn(() => request)
  const transport = createOllamaTransport(config, { lookup: async () => [address], connect })
  expect((await transport.listModels()).status).toBe(200)
  expect((await transport.inspectModel('fixture:latest')).status).toBe(200)
  expect((await transport.chat({ model: 'fixture:latest', messages: [] }, { stream: true })).status).toBe(200)
  const calls = request.mock.calls.map(([call]) => call)
  expect(calls.map(call => [call.method, call.url])).toEqual([
    ['GET', config.origin + '/api/tags'], ['POST', config.origin + '/api/show'], ['POST', config.origin + '/api/chat'],
  ])
  expect(await calls[1]?.json()).toEqual({ model: 'fixture:latest' })
  expect(await calls[2]?.json()).toEqual({ model: 'fixture:latest', messages: [] })
  expect(connect.mock.calls).toEqual([[address], [address], [address]])
})

test('fails closed on any non-matching address, redirects and cancellation', async () => {
  const request = vi.fn<RequestTransport>().mockResolvedValue(new Response(null, {
    status: 307, headers: { location: config.origin + '/api/chat' },
  }))
  const connect = vi.fn(() => request)
  const mismatch = createOllamaTransport(config, { lookup: async () => [address, { address: '10.40.0.6', family: 4 }], connect })
  await expect(mismatch.listModels()).rejects.toMatchObject({ code: 'network.address_denied' })
  expect(connect).not.toHaveBeenCalled()
  const pinned = createOllamaTransport(config, { lookup: async () => [address], connect })
  await expect(pinned.listModels()).rejects.toMatchObject({ code: 'network.redirect_denied' })
  await expect(pinned.listModels(AbortSignal.abort())).rejects.toMatchObject({ code: 'network.cancelled' })
  expect(request).toHaveBeenCalledOnce()
})

test('allows only the exact loopback origin or HTTPS with a private pin and cloud disabled', async () => {
  for (const value of [
    { ...config, cloudDisabled: false }, { origin: config.origin, address: config.address },
    { ...config, address: '169.254.169.254' }, { ...config, address: 'fd00:ec2::254' },
    { ...config, origin: 'https://ollama.example.test/api/tags' },
    { ...config, origin: 'http://10.40.0.5:11434' },
    { ...config, origin: 'http://127.0.0.1:11434' },
    { ...config, origin: 'http://127.0.0.1:11435', address: '127.0.0.1' },
  ]) expect(ollamaConfiguration.safeParse(value).success).toBe(false)
  const lookup = vi.fn(async () => [address])
  const request = vi.fn<RequestTransport>(async () => Response.json({ models: [] }))
  const connect = vi.fn(() => request)
  const loopback = createOllamaTransport({
    origin: 'http://127.0.0.1:11434', address: '127.0.0.1', cloudDisabled: true,
  }, { lookup, connect })
  expect((await loopback.listModels()).status).toBe(200)
  expect(lookup).not.toHaveBeenCalled()
  expect(connect).toHaveBeenCalledExactlyOnceWith({ address: '127.0.0.1', family: 4 })
})

test('uses a bounded longer timeout for image generation without changing text requests', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout')
  const request = vi.fn<RequestTransport>(async () => Response.json({}))
  const transport = createOllamaTransport(config, { lookup: async () => [address], connect: () => request })
  try {
    await transport.chat({ model: 'fixture:latest', messages: [{ role: 'user', content: 'Page', images: ['AAEC'] }] }, { stream: false })
    expect(timeout).toHaveBeenCalledWith(240_000)
    timeout.mockClear()
    await transport.chat({ model: 'fixture:latest', messages: [{ role: 'user', content: 'Text' }] }, { stream: false })
    expect(timeout).toHaveBeenCalledWith(120_000)
    expect(timeout).not.toHaveBeenCalledWith(240_000)
  } finally { timeout.mockRestore() }
})
