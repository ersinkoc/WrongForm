import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { MAX_REALTIME_MESSAGE_BYTES, parseRealtimeServerFrame } from '@wrongform/builder-core'
import type { RealtimeClientMessage, RealtimeServerMessage } from '@wrongform/builder-core'
import { createIdentitySessions, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { sessionCookies, startConfiguredServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue, postgresDraftSubscriber, postgresOutboxSubscriber } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://builder.example.test'

function connect(port: number, cookie: string, from = origin) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/v1/realtime`, { headers: { origin: from, cookie } })
  const answers: RealtimeServerMessage[] = []
  socket.addEventListener('message', ({ data }) => {
    const parsed = parseRealtimeServerFrame(data)
    if (parsed.success) answers.push(parsed.data)
  })
  return {
    socket,
    open: () => once(socket, 'open', { signal: AbortSignal.timeout(5_000) }),
    send: (message: RealtimeClientMessage) => socket.send(JSON.stringify(message)),
    receive: <T extends RealtimeServerMessage['t']>(type: T) => expect.poll(() =>
      answers.find(message => message.t === type), { timeout: 5_000 }),
  }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('delivers committed draft revisions between independent API gateways', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const tenantId = newId('tnt')
    const workspaceId = newId('ws')
    const roleId = newId('rol')
    const userId = newId('usr')
    const formId = newId('frm')
    const secret = Buffer.alloc(32, 56)
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('realtime-test', 'Realtime test', '{}')")
    await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1, 'realtime-test', 'Realtime', 'active', 'realtime-test')", [tenantId])
    await pool.query("INSERT INTO core.users (id, email, name) VALUES ($1, 'editor@example.test', 'Editor')", [userId])
    await pool.query("INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1, $2, 'editor', 'Editor', ARRAY['forms:read','forms:edit'])", [roleId, tenantId])
    await pool.query("INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, $4, 'active')", [newId('mem'), tenantId, userId, roleId])
    await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1, $2, 'Workspace')", [workspaceId, tenantId])
    await pool.query(`
      INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
      VALUES ($1, $2, $3, 'Realtime form', 'realtime-form', 'draft', $4::jsonb, $5)
    `, [formId, tenantId, workspaceId, emptySchema('en'), userId])
    const database = identityDatabase(pool, ['jobs', 'outbox', 'migrations', 'plugins'])
    const sessions = createIdentitySessions(database, { masterKey: secret })
    const session = await sessions.issue(userId, { mfaSatisfied: false })
    await sessions.switchTenant(session, tenantId)
    const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
    const start = () => {
      const queue = new PostgresJobQueue(url, () => {})
      return startConfiguredServer({
        config: { publicUrl: origin, mode: 'api', database: { url }, storage: { default: 'local' }, masterKey: secret.toString('base64') },
        database, directory: process.cwd(), installationPool: pool, queue, subscribe: postgresOutboxSubscriber(url),
        subscribeDrafts: postgresDraftSubscriber(url), closeInfrastructure: () => queue.close(),
        hookLogger: { warn() {}, error() {} },
        http: {
          hostname: '127.0.0.1', port: 0,
          adminDirectory: fileURLToPath(new URL('../../../apps/admin/dist/', import.meta.url)),
          browserDirectory: fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)),
        },
      })
    }

    const first = await start()
    try {
      const second = await start()
      try {
        const firstPort = first.address?.port ?? expect.unreachable('First API listener missing')
        const secondPort = second.address?.port ?? expect.unreachable('Second API listener missing')
        const editor = connect(firstPort, cookie)
        const viewer = connect(secondPort, cookie)
        await Promise.all([editor.open(), viewer.open()])
        const denied = connect(firstPort, cookie, 'https://other.example.test')
        await once(denied.socket, 'error', { signal: AbortSignal.timeout(5_000) })
        const missing = connect(firstPort, '')
        await once(missing.socket, 'error', { signal: AbortSignal.timeout(5_000) })
        editor.send({ t: 'join', formId, sinceRev: 0 })
        viewer.send({ t: 'join', formId, sinceRev: 0 })
        await editor.receive('joined').toMatchObject({ rev: 0, missed: [] })
        await viewer.receive('joined').toMatchObject({ rev: 0, missed: [] })
        editor.send({ t: 'tx', formId, baseRev: 0, tx: { txId: 'ws-edit', source: 'user',
          ops: [{ opId: 'ws-op', op: { kind: 'form.set', path: ['print', 'showQr'], value: true } }],
        } })
        await editor.receive('ack').toMatchObject({ txId: 'ws-edit', receipt: { rev: 1 } })
        await editor.receive('ops').toMatchObject({ formId, rev: 1 })
        await viewer.receive('ops').toMatchObject({ formId, rev: 1, items: [{ rev: 1, txId: 'ws-edit', opId: 'ws-op' }] })
        viewer.socket.close()
        const resumed = connect(secondPort, cookie)
        await resumed.open()
        resumed.send({ t: 'join', formId, sinceRev: 0 })
        await resumed.receive('joined').toMatchObject({ rev: 1, missed: [{ rev: 1, opId: 'ws-op' }] })
        await pool.query("UPDATE core.roles SET permissions = ARRAY['forms:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        resumed.send({ t: 'tx', formId, baseRev: 1, tx: { txId: 'denied', source: 'user',
          ops: [{ opId: 'denied-op', op: { kind: 'form.set', path: ['print', 'showQr'], value: false } }],
        } })
        await resumed.receive('reject').toMatchObject({ txId: 'denied', code: 'auth.forbidden' })
        await pool.query("UPDATE core.roles SET permissions = '{}' WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        resumed.send({ t: 'ping' })
        await resumed.receive('error').toMatchObject({ formId, code: 'auth.forbidden' })
        const closed = once(resumed.socket, 'close', { signal: AbortSignal.timeout(5_000) })
        resumed.socket.send('x'.repeat(MAX_REALTIME_MESSAGE_BYTES + 1))
        expect((await closed)[0]).toMatchObject({ code: 1009 })
      } finally { await second.stop() }
    } finally { await first.stop() }
  })
}, 25_000)
