import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createConnection } from 'node:net'
import { EventConsumers } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { createHttpApp } from './http/app.js'
import type { HttpRoute } from './http/route.js'
import { runServer, runServerProcess, startServer } from './main.js'
import type { RunningServer } from './main.js'

function fixture(routes: readonly HttpRoute[] = []) {
  const order: string[] = []
  const jobs = { startWorker: vi.fn(async () => { order.push('jobs.start') }) }
  const kernel = { jobs, stop: vi.fn(async () => { order.push('kernel.stop') }) }
  const closeInfrastructure = vi.fn(async () => { order.push('infrastructure.close') })
  const unsubscribe = vi.fn(async () => { order.push('events.stop') })
  const worker = {
    events: {
      consumers: new EventConsumers(),
      dispatcher: { runOnce: vi.fn(async () => 0) },
      deliveries: { enqueueDue: vi.fn(async () => 0), handle: vi.fn(async () => 'consumed' as const) },
      queue: { ensureQueue: vi.fn(async () => {}), work: vi.fn(async () => async () => {}) },
      subscribe: vi.fn(async () => { order.push('events.start'); return unsubscribe }),
      report: vi.fn(),
    },
    reportJobFailure: vi.fn(),
  }
  const readiness = { postgres: () => true, migrations: () => true, criticalPlugins: () => true }
  const http = { app: createHttpApp({ version: '1.0.0', readiness, routes }), hostname: '127.0.0.1', port: 0 }
  return { order, kernel, closeInfrastructure, worker, http, unsubscribe }
}

function origin(server: RunningServer) {
  if (!server.address) throw new Error('Expected an HTTP address')
  return `http://${server.address.address}:${server.address.port}`
}

function latch() {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}

test('API mode serves the HTTP application and never starts kernel workers', async () => {
  const setup = fixture()
  const server = await startServer({ mode: 'api', ...setup })
  try {
    const response = await fetch(`${origin(server)}/healthz`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: 'ok' })
    expect(setup.kernel.jobs.startWorker).not.toHaveBeenCalled()
    expect(setup.worker.events.subscribe).not.toHaveBeenCalled()
  } finally {
    await server.stop()
  }
  expect(setup.order).toEqual(['kernel.stop', 'infrastructure.close'])
  await expect(fetch(`${origin(server)}/healthz`)).rejects.toThrow()
})

test('drains a TLS permission port separately from the public listener', async () => {
  const setup = fixture()
  const server = await startServer({
    mode: 'api', ...setup,
    tlsPermission: { hostname: '127.0.0.1', port: 0, app: { async fetch() { return new Response(null, { status: 200 }) } } },
  })
  const { tlsPermissionAddress } = server
  expect(tlsPermissionAddress).toBeDefined()
  const uri = `http://127.0.0.1:${tlsPermissionAddress?.port}/api/internal/tls/allowed`
  try {
    expect((await fetch(uri)).status).toBe(200)
    expect((await fetch(origin(server) + '/api/internal/tls/allowed')).status).toBe(404)
  } finally { await server.stop() }
  await expect(fetch(uri)).rejects.toThrow()
})

test('worker mode runs jobs, outbox and rate limit cleanup without acquiring an HTTP address', async () => {
  const setup = fixture()
  const prune = vi.fn(async () => { setup.order.push('rate-limit.prune') })
  const server = await startServer({
    mode: 'worker', ...setup, worker: { ...setup.worker, rateLimitCleanup: { limiter: { prune }, reportFailure: vi.fn() } },
  })
  try {
    expect(server.address).toBeNull()
    expect(setup.kernel.jobs.startWorker).toHaveBeenCalledWith(setup.worker.reportJobFailure)
    await vi.waitFor(() => expect(setup.worker.events.dispatcher.runOnce).toHaveBeenCalledOnce())
    expect(setup.worker.events.deliveries.enqueueDue).toHaveBeenCalledOnce()
    expect(prune).toHaveBeenCalledOnce()
  } finally {
    await Promise.all([server.stop(), server.stop()])
  }
  expect(setup.order).toEqual(['jobs.start', 'events.start', 'rate-limit.prune', 'events.stop', 'kernel.stop', 'infrastructure.close'])
})

test.runIf(process.platform === 'linux')('worker readiness starts after job initialization and closes before worker cleanup', async () => {
  const setup = fixture()
  const name = 'wrongform-worker-' + randomUUID()
  const initialized = latch()
  setup.kernel.jobs.startWorker.mockImplementationOnce(() => initialized.promise)
  async function connectToWorker() {
    const connection = createConnection('\0' + name)
    try { await once(connection, 'connect') } finally { connection.destroy() }
  }
  const draining = vi.fn(async () => {
    await expect(connectToWorker()).rejects.toMatchObject({ code: 'ECONNREFUSED' })
  })
  const starting = startServer({ ...setup, mode: 'worker', workerReadinessSocket: name,
    worker: { ...setup.worker, async startWebhookDelivery() { return draining } } })
  try {
    await expect(connectToWorker()).rejects.toMatchObject({ code: 'ECONNREFUSED' })
    initialized.release()
    const server = await starting
    expect(server.address).toBeNull()
    await expect(connectToWorker()).resolves.toBeUndefined()
  } finally {
    initialized.release()
    await (await starting).stop()
  }
  expect(draining).toHaveBeenCalledOnce()
})

test('all mode drains active HTTP before stopping the worker, kernel and infrastructure', async () => {
  const entered = latch()
  const finish = latch()
  const setup = fixture([{
    method: 'get', path: '/example', operationId: 'example', summary: 'Example',
    responses: { 204: { description: 'Complete' } },
    async handler() {
      entered.release()
      await finish.promise
      return new Response(null, { status: 204 })
    },
  }])
  const server = await startServer({ mode: 'all', ...setup })
  const response = fetch(`${origin(server)}/example`, { headers: { connection: 'close' } })
  try {
    await entered.promise
    const stopping = server.stop()
    expect(server.stop()).toBe(stopping)
    await expect(fetch(`${origin(server)}/healthz`, { headers: { connection: 'close' } })).rejects.toThrow()
    expect(setup.order).toEqual(['jobs.start', 'events.start'])
    finish.release()
    expect((await response).status).toBe(204)
    await stopping
  } finally {
    finish.release()
    await server.stop()
  }
  expect(setup.order).toEqual(['jobs.start', 'events.start', 'events.stop', 'kernel.stop', 'infrastructure.close'])
})

test('shutdown disconnects a response that exceeds the HTTP drain period', async () => {
  const entered = latch()
  const response = latch()
  const setup = fixture([{
    method: 'get', path: '/hold', operationId: 'hold', summary: 'Hold response',
    responses: { 204: { description: 'Complete' } },
    async handler() {
      entered.release()
      await response.promise
      return new Response(null, { status: 204 })
    },
  }])
  const server = await startServer({ mode: 'api', ...setup, http: { ...setup.http, drainTimeoutMs: 25 } })
  const request = expect(fetch(`${origin(server)}/hold`)).rejects.toThrow()
  try {
    await entered.promise
    await server.stop()
    await request
    expect(setup.order).toEqual(['kernel.stop', 'infrastructure.close'])
  } finally {
    response.release()
    await server.stop()
  }
})

test('a failed HTTP bind rolls back both workers and preserves startup and cleanup errors', async () => {
  const occupied = await startServer({ mode: 'api', ...fixture() })
  const setup = fixture()
  const cleanup = new Error('Kernel shutdown failed')
  setup.kernel.stop.mockRejectedValueOnce(cleanup)
  try {
    await expect(startServer({
      mode: 'all', ...setup, http: { ...setup.http, port: occupied.address?.port ?? -1 },
    })).rejects.toMatchObject({
      errors: [expect.objectContaining({ code: 'EADDRINUSE' }), expect.objectContaining({ errors: [cleanup] })],
    })
  } finally {
    await occupied.stop()
  }
  expect(setup.order).toEqual(['jobs.start', 'events.start', 'events.stop', 'infrastructure.close'])
})

test.each(['SIGINT', 'SIGTERM'] as const)('the process runner drains on %s and removes its listeners', async signal => {
  const previous = process.listeners(signal)
  const setup = fixture()
  const running = runServer({ mode: 'worker', ...setup })
  const listener = process.listeners(signal).find(candidate => !previous.includes(candidate))
  expect(listener).toBeDefined()
  try {
    await vi.waitFor(() => expect(setup.worker.events.subscribe).toHaveBeenCalledOnce())
  } finally {
    listener?.(signal)
    await running
  }
  expect(process.listeners(signal)).toEqual(previous)
  expect(setup.order).toEqual(['jobs.start', 'events.start', 'events.stop', 'kernel.stop', 'infrastructure.close'])
})

test('SIGUSR2 closes reused HTTP connections without interrupting responses before SIGTERM', async () => {
  const previous = process.listeners('SIGUSR2')
  const previousStop = process.listeners('SIGTERM')
  const ready = latch()
  let server: RunningServer | undefined
  const running = runServerProcess(signal => startServer({ mode: 'api', ...fixture() }, signal), started => {
    server = started
    ready.release()
  })
  try {
    await ready.promise
    const active = server ?? expect.unreachable('Expected the API listener')
    const url = `${origin(active)}/healthz`
    const before = await fetch(url)
    expect(await before.json()).toEqual({ status: 'ok' })
    expect(before.headers.get('connection')).toBe('keep-alive')

    const drain = process.listeners('SIGUSR2').find(candidate => !previous.includes(candidate))
    expect(drain).toBeDefined()
    drain?.('SIGUSR2')
    const during = await fetch(url)
    expect(during.status).toBe(200)
    expect(during.headers.get('connection')).toBe('close')
    expect(await during.json()).toEqual({ status: 'ok' })
    const next = await fetch(url)
    expect(await next.json()).toEqual({ status: 'ok' })
  } finally {
    const stop = process.listeners('SIGTERM').find(candidate => !previousStop.includes(candidate))
    stop?.('SIGTERM')
    await running
  }
  expect(process.listeners('SIGUSR2')).toEqual(previous)
})

test('a signal during worker startup skips the remaining startup stages and still closes resources', async () => {
  const previous = process.listeners('SIGTERM')
  const starting = latch()
  const setup = fixture()
  setup.kernel.jobs.startWorker.mockImplementationOnce(async () => starting.promise)
  const running = runServer({ mode: 'all', ...setup })
  const listener = process.listeners('SIGTERM').find(candidate => !previous.includes(candidate))
  expect(listener).toBeDefined()
  listener?.('SIGTERM')
  starting.release()
  await running
  expect(setup.worker.events.subscribe).not.toHaveBeenCalled()
  expect(setup.order).toEqual(['kernel.stop', 'infrastructure.close'])
  expect(process.listeners('SIGTERM')).toEqual(previous)
})
