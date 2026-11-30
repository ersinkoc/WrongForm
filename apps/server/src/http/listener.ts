import { once } from 'node:events'
import { createServer } from 'node:http'
import { getRequestListener } from '@hono/node-server'
import type { HttpApp } from './adapter.js'

export interface HttpListenerOptions {
  readonly app: HttpApp
  readonly hostname: string
  readonly port: number
  readonly drainTimeoutMs?: number
}

export async function startHttpListener({ app, hostname, port, drainTimeoutMs = 30_000 }: HttpListenerOptions) {
  if (!Number.isInteger(drainTimeoutMs) || drainTimeoutMs < 1 || drainTimeoutMs > 2_147_483_647) {
    throw new RangeError('HTTP drain timeout must be a positive timer duration')
  }
  const server = createServer(getRequestListener(
    (request, { incoming }) => app.fetch(request, incoming.socket.remoteAddress),
    { overrideGlobalObjects: false },
  ))
  server.listen(port, hostname)
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') {
    await server[Symbol.asyncDispose]()
    throw new Error('Expected a TCP address for the HTTP listener')
  }
  return {
    address,
    async stop() {
      const timer = setTimeout(() => server.closeAllConnections(), drainTimeoutMs).unref()
      try {
        await server[Symbol.asyncDispose]()
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
