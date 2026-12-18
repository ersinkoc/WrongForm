import { once } from 'node:events'
import { createServer } from 'node:http'
import { request } from '@playwright/test'
import { expect, test } from 'vitest'
import { readPurchaseTracking } from './workflow.e2e.js'

const fixtureProof = 'synthetic-receipt-proof'
const closed = { status: { en: 'Closed' } }
const invalidBody = 'private fixture response'

test.each([
  { name: 'recovers from one connection reset', replies: ['reset', 200], expected: closed },
  { name: 'reports a second connection reset', replies: ['reset', 'reset'], error: 'tracking request failed' },
  { name: 'reports HTTP errors immediately', replies: [503], error: 'tracking returned HTTP 503' },
  { name: 'reports invalid tracking JSON', replies: ['invalid-json'], error: 'tracking response has an invalid format' },
  { name: 'reports an invalid tracking shape', replies: ['invalid-shape'], error: 'tracking response has an invalid format' },
] as const)('$name', async scenario => {
  let attempts = 0
  const proofs: (string | undefined)[] = []
  const server = createServer((incoming, outgoing) => {
    proofs.push(incoming.headers.authorization)
    const reply = scenario.replies[attempts++]
    if (reply === 'reset') {
      incoming.socket.resetAndDestroy()
      return
    }
    outgoing.writeHead(typeof reply === 'number' ? reply : 200, { 'Content-Type': 'application/json' })
    outgoing.end(reply === 200 ? JSON.stringify(closed) : reply === 'invalid-shape' ? JSON.stringify({ value: invalidBody }) : invalidBody)
  }).listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing fixture listener')
    const endpoint = new URL(`http://127.0.0.1:${address.port}/api/public/v1/response-status`)
    const client = await request.newContext()
    try {
      const lookup = readPurchaseTracking(client, endpoint, fixtureProof)
      if ('error' in scenario) {
        await expect(lookup).rejects.toEqual(new Error(scenario.error))
      } else {
        await expect(lookup).resolves.toEqual(scenario.expected)
      }
      expect(proofs).toEqual(scenario.replies.map(() => 'Bearer ' + fixtureProof))
    } finally { await client.dispose() }
  } finally { await server[Symbol.asyncDispose]() }
})
