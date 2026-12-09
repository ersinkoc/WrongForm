import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { RequestListener, Server } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { createSecureContext } from 'node:tls'
import { getRequestListener } from '@hono/node-server'
import { WfError } from '@wrongform/kernel'
import type { WrongformConfig } from '@wrongform/kernel'
import type { HttpApp } from './adapter.js'

interface ListenerTls {
  readonly cert: Buffer
  readonly key: Buffer
  readonly minVersion: 'TLSv1.2'
}

export async function loadHttpListenerTls({ certificateFile, keyFile }: NonNullable<WrongformConfig['httpTls']>): Promise<ListenerTls> {
  try {
    const [cert, key] = await Promise.all([readFile(certificateFile), readFile(keyFile)])
    const settings = { cert, key, minVersion: 'TLSv1.2' } as const
    createSecureContext(settings)
    return settings
  } catch {
    throw new WfError('validation.wrongform_http_tls', 'The HTTPS listener requires a readable certificate and matching private key')
  }
}

export interface HttpListenerOptions {
  readonly app: HttpApp
  readonly hostname: string
  readonly port: number
  readonly drainTimeoutMs?: number
  readonly tls?: ListenerTls
  readonly realtime?: (server: Server) => Promise<() => Promise<void>>
}

export async function startHttpListener({ app, hostname, port, drainTimeoutMs = 30_000, realtime, tls }: HttpListenerOptions) {
  if (!Number.isInteger(drainTimeoutMs) || drainTimeoutMs < 1 || drainTimeoutMs > 2_147_483_647) {
    throw new RangeError('HTTP drain timeout must be a positive timer duration')
  }
  let draining = false
  const handleRequest = getRequestListener(
    (request, { incoming }) => app.fetch(request, incoming.socket.remoteAddress),
    { overrideGlobalObjects: false },
  )
  const dispatch: RequestListener = (incoming, outgoing) => {
    if (draining) {
      outgoing.shouldKeepAlive = false
      outgoing.setHeader('connection', 'close')
    }
    if (incoming.method === 'TRACE') {
      outgoing.writeHead(501, { 'Cache-Control': 'no-store', 'Content-Length': '0' })
      outgoing.end()
      return
    }
    return handleRequest(incoming, outgoing)
  }
  const server = tls ? createHttpsServer(tls, dispatch) : createServer(dispatch)
  const stopRealtime = await realtime?.(server)
  try {
    server.listen(port, hostname)
    await once(server, 'listening')
  } catch (error) {
    const [cleanup] = await Promise.allSettled([Promise.resolve().then(stopRealtime)])
    if (cleanup.status === 'rejected') {
      throw new AggregateError([error, cleanup.reason], 'Listener startup and realtime cleanup failed', { cause: error })
    }
    throw error
  }
  const address = server.address()
  if (!address || typeof address === 'string') {
    try { await stopRealtime?.() } finally { await server[Symbol.asyncDispose]() }
    throw new Error('Expected a TCP address for the HTTP listener')
  }
  return {
    address,
    beginDrain() { draining = true },
    async stop() {
      const timer = setTimeout(() => server.closeAllConnections(), drainTimeoutMs).unref()
      try {
        const closed = await Promise.allSettled([server[Symbol.asyncDispose](), stopRealtime?.()])
        const failures = closed.flatMap(result => result.status === 'rejected' ? [result.reason] : [])
        if (failures.length) throw new AggregateError(failures, 'HTTP listener shutdown failed')
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
