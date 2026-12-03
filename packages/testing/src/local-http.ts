import { once } from 'node:events'
import { createServer } from 'node:http'
import type { RequestListener } from 'node:http'

/** Provides an ephemeral loopback endpoint for exercising an HTTP adapter. */
export async function createLocalHttpFixture(handler: RequestListener): Promise<{ readonly origin: string } & AsyncDisposable> {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') {
    await server[Symbol.asyncDispose]()
    throw new Error('Missing local HTTP fixture address')
  }
  return { origin: `http://127.0.0.1:${address.port}`, [Symbol.asyncDispose]: () => server[Symbol.asyncDispose]() }
}
