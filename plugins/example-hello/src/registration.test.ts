import type { PluginEventContext, PluginHttpContext, ServerContext } from '@wrongform/plugin-sdk'
import { expect, test, vi } from 'vitest'
import builder from './builder.js'
import { helloField } from './field.js'
import { helloGreet } from './greet.js'
import print from './print.js'
import runtime from './runtime.js'
import server from './server.js'

test('registers the server contributions and serves a fixed greeting', async () => {
  const field = vi.fn()
  const fn = vi.fn()
  const hook = vi.fn()
  const on = vi.fn<PluginEventContext['on']>()
  const route = vi.fn<PluginHttpContext['route']>()
  const tool = vi.fn<ServerContext['aiTools']['register']>()
  server({
    fields: { register: field }, functions: { register: fn }, hooks: { on: hook },
    events: { on }, http: { route }, aiTools: { register: tool }, log: { info: vi.fn() },
  })

  expect(field).toHaveBeenCalledExactlyOnceWith(helloField)
  expect(fn).toHaveBeenCalledExactlyOnceWith(helloGreet)
  const registered = tool.mock.lastCall?.[0] ?? expect.unreachable('Expected the greeting tool')
  expect(registered).toMatchObject({ name: 'greet', features: ['builder.chat'] })
  expect(registered.inputSchema.safeParse({ name: '' }).success).toBe(false)
  const input = registered.inputSchema.parse({ name: 'Ada' })
  await expect(registered.run(input, { tenantId: 'fixture', feature: 'builder.chat', signal: new AbortController().signal }))
    .resolves.toEqual({ message: 'Hello, Ada!' })
  expect(hook).toHaveBeenCalledExactlyOnceWith('form.beforePublish', expect.any(Function))
  expect(on).toHaveBeenCalledExactlyOnceWith('tenant.created', expect.any(Function), { consumer: 'observe-tenant' })
  expect(route).toHaveBeenCalledExactlyOnceWith('GET', '/hello', expect.any(Function), { auth: 'public' })
  const request = new Request('https://wrongform.test/api/v1/plugins/example-hello/hello')
  const response = await route.mock.lastCall?.[2](request, { tenantId: null, params: {}, body: undefined, signal: request.signal })
  expect(response?.status).toBe(200)
  await expect(response?.json()).resolves.toEqual({ message: 'Hello, WrongForm!' })
})

test('registers the shared field and greeting alongside the three client contributions', () => {
  const field = vi.fn()
  const fn = vi.fn()
  const renderer = vi.fn()
  const palette = vi.fn()
  const printer = vi.fn()
  runtime({ fields: { register: field, registerRenderer: renderer, registerDisplayRenderer: vi.fn() }, functions: { register: fn } })
  builder({ palette: { add: palette } })
  print({ fields: { registerPrinter: printer } })

  expect(field).toHaveBeenCalledExactlyOnceWith(helloField)
  expect(fn).toHaveBeenCalledExactlyOnceWith(helloGreet)
  expect(renderer).toHaveBeenCalledExactlyOnceWith('hello', expect.any(Function))
  expect(palette).toHaveBeenCalledExactlyOnceWith({ type: 'example-hello/hello', group: 'basic' })
  expect(printer).toHaveBeenCalledExactlyOnceWith('hello', expect.any(Function))
  expect(helloGreet.name).toBe('hello.greet')
  expect(helloGreet.impl(['Ada'])).toBe('Hello, Ada!')
  expect(helloGreet.impl([null])).toBeNull()
})
