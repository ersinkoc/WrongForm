import { setImmediate } from 'node:timers/promises'
import { expect, test, vi } from 'vitest'
import { createRendererApp } from '../src/app.js'

const token = 'synthetic-renderer-readiness-test'
const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' }
const input = JSON.stringify({ html: '<p>Fixture</p>', assets: {}, paper: 'A4', orientation: 'portrait', timeoutMs: 1_000,
  marginsMm: { top: 10, right: 10, bottom: 10, left: 10 } })

test('rejects new work without opening a request body when Chromium is unavailable', async () => {
  const render = vi.fn(async () => new Uint8Array())
  const app = createRendererApp({ token, ready: () => false, render })
  expect((await app.request('/healthz')).status).toBe(503)
  expect((await app.request('/pdf', { method: 'POST' })).status).toBe(401)
  for (const path of ['/pdf', '/rasterize']) {
    const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => controller.close())
    const options = { method: 'POST', headers,
      body: new ReadableStream({ pull }, { highWaterMark: 0 }), duplex: 'half',
    }
    const response = await app.fetch(new Request('http://renderer.test' + path, options))
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ code: 'renderer.unavailable' })
    expect(pull).not.toHaveBeenCalled()
  }
  expect(render).not.toHaveBeenCalled()
})

test('does not execute a waiting document after readiness is lost', async () => {
  let ready = true
  let start = () => {}
  let finish = () => {}
  const started = new Promise<void>(resolve => { start = resolve })
  const finishing = new Promise<void>(resolve => { finish = resolve })
  const render = vi.fn(async () => {
    start()
    await finishing
    return new Uint8Array([37, 80, 68, 70, 45])
  })
  const app = createRendererApp({ token, ready: () => ready, render, concurrency: 1 })
  const post = () => app.request('/pdf', { method: 'POST', headers, body: input })
  const active = post()
  await started
  const waiting = post()
  await setImmediate()
  ready = false
  finish()

  expect((await active).status).toBe(200)
  const response = await waiting
  expect(response.status).toBe(503)
  expect(await response.json()).toEqual({ code: 'renderer.unavailable' })
  expect(render).toHaveBeenCalledOnce()
})

test('does not execute a document request whose body arrived after readiness was lost', async () => {
  let ready = true
  let read = () => {}
  let sendBody = () => {}
  const reading = new Promise<void>(resolve => { read = resolve })
  const sending = new Promise<void>(resolve => { sendBody = resolve })
  const render = vi.fn(async () => new Uint8Array())
  const app = createRendererApp({ token, ready: () => ready, render })
  const body = new ReadableStream<Uint8Array>({ async pull(controller) {
    read()
    await sending
    controller.enqueue(new TextEncoder().encode(input))
    controller.close()
  } }, { highWaterMark: 0 })
  const options = { method: 'POST', headers, body, duplex: 'half' }
  const pending = app.fetch(new Request('http://renderer.test/pdf', options))
  await reading
  ready = false
  sendBody()

  expect((await pending).status).toBe(503)
  expect(render).not.toHaveBeenCalled()
})
