import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile, realpath } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const [hostname, userId, seed] = process.argv.slice(2)
const ca = process.env.WRONGFORM_SMOKE_CADDY_CA
assert.ok(hostname && userId && seed && ca, 'Expected realtime fixture and Caddy CA')
const { tenantId, sampleFormId: formId } = JSON.parse(seed)
assert.ok(tenantId && formId, 'Expected the seeded tenant and draft IDs')
const cli = pathToFileURL(await realpath('/opt/wrongform/node_modules/@wrongform/cli/dist/cli.js'))
const server = new URL('../../server/dist/index.js', cli)
const { createDatabasePools, createIdentitySessions } = await import(new URL('../../kernel/dist/index.js', cli))
const { postgresDriver } = await import(new URL('../../postgres/dist/index.js', cli))
const { sessionCookies } = await import(server)
const { WebSocket } = createRequire(server)('ws')

const config = JSON.parse(await readFile('/var/lib/wrongform/config.json', 'utf8'))
const database = await createDatabasePools(config.database, postgresDriver)
try {
  const identity = createIdentitySessions(database, { masterKey: Buffer.from(config.masterKey, 'base64') })
  const session = await identity.issue(userId, { mfaSatisfied: true })
  await identity.switchTenant(session, tenantId)
  const cookie = sessionCookies(session)[0].split(';', 1)[0]
  assert.ok(cookie?.startsWith('__Host-wf_session='), 'Expected a host-prefixed management session')

  const deadline = AbortSignal.timeout(10_000)
  const socket = new WebSocket('wss://caddy/api/v1/realtime', {
    ca, servername: hostname, headers: { Host: hostname, Cookie: cookie },
    origin: 'https://' + hostname, handshakeTimeout: 8_000,
  })
  try {
    const [[upgrade]] = await Promise.all([once(socket, 'upgrade', { signal: deadline }), once(socket, 'open', { signal: deadline })])
    assert.equal(upgrade.statusCode, 101)
    assert.equal(upgrade.socket.encrypted, true)
    assert.equal(upgrade.socket.authorized, true)
    const response = once(socket, 'message', { signal: deadline })
    socket.send(JSON.stringify({ t: 'join', formId, sinceRev: 0 }))
    const [frame] = await response
    const joined = JSON.parse(frame.toString())
    assert.equal(joined.t, 'joined')
    assert.equal(joined.formId, formId)
    assert.ok(Number.isInteger(joined.rev))
    process.stdout.write('Caddy forwarded an authenticated WSS editor join with a verified certificate.\n')
  } finally { socket.terminate() }
} finally { await database.close() }
