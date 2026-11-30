import { once } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createAdaptorServer, upgradeWebSocket } from '@hono/node-server'
// @ts-expect-error Spark 1.1.1 does not expose its bundled declarations through its ESM exports map.
import spark from '@oxog/spark'
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import { expect, expectTypeOf, test } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'

test('Hono exposes typed params, streamed body, SSE and Node WebSocket upgrade', async () => {
  const app = new Hono()
    .post('/upload/:id', async context => {
      expectTypeOf(context.req.param()).toEqualTypeOf<{ id: string }>()
      const reader = context.req.raw.body?.getReader()
      const first = await reader?.read()
      await reader?.cancel()
      return context.text(`${context.req.param('id')}:${new TextDecoder().decode(first?.value)}`)
    })
    .get('/events', context => streamSSE(context, async stream => {
      await stream.writeSSE({ event: 'ready', data: 'sample' })
    }))
    .get('/socket', upgradeWebSocket(() => ({
      onMessage(event, socket) { socket.send(`echo:${event.data}`) },
    })))
  const websocket = new WebSocketServer({ noServer: true })
  const server = createAdaptorServer({
    fetch: app.fetch,
    // @ts-expect-error Node Server 2.1.11 and @types/ws 8.18.2 disagree on optional overloads.
    websocket: { server: websocket },
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected a TCP listener')
  try {
    const url = `http://127.0.0.1:${address.port}`
    expect(await fetch(`${url}/upload/test`, { method: 'POST', body: 'chunk' }).then(result => result.text())).toBe('test:chunk')
    const events = await fetch(`${url}/events`)
    expect(events.headers.get('content-type')).toContain('text/event-stream')
    expect(await events.text()).toContain('event: ready\ndata: sample\n\n')
    const client = new WebSocket(`ws://127.0.0.1:${address.port}/socket`)
    try {
      await once(client, 'open')
      const reply = once(client, 'message')
      client.send('sample')
      expect(String((await reply)[0])).toBe('echo:sample')
    } finally {
      client.close()
    }
  } finally {
    websocket.close()
    server.close()
  }
})

test('Spark streams via Node request and response and leaves upgrade at the raw server', async () => {
  const app = new spark.Spark()
  app.post('/upload', async ({ req, res }: { req: IncomingMessage; res: ServerResponse }) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    res.setHeader('content-type', 'text/event-stream')
    res.end(`data: ${Buffer.concat(chunks).toString('utf8')}\n\n`)
  })
  await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve))
  try {
    const result = await fetch(`http://127.0.0.1:${app.server.address().port}/upload`, { method: 'POST', body: 'chunk' })
    expect(await result.text()).toBe('data: chunk\n\n')
    expect(app.server.listenerCount('upgrade')).toBe(0)
  } finally {
    await app.close()
  }
})
