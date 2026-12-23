import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createHttpBuilderTransport, createWebSocketBuilderTransport, MAX_REALTIME_MESSAGE_BYTES, parseRealtimeServerFrame } from '@wrongform/builder-core'
import { createIdentitySessions, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import type { HookLogger } from '@wrongform/kernel'
import { identifyAccessLink, sessionCookies, startConfiguredServer, startRespondentSession } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { connectRealtime, seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber, postgresRealtimeSubscriber } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://builder.example.test'

function startGateway(pool: Parameters<typeof seedRealtimeForm>[0], url: string, database: Awaited<ReturnType<typeof seedRealtimeForm>>['database'], secret: Buffer,
  hookLogger: HookLogger = { warn() {}, error() {} }) {
  const queue = new PostgresJobQueue(url, () => {})
  return startConfiguredServer({
    config: { publicUrl: origin, mode: 'api', database: { url }, storage: { default: 'local' }, masterKey: secret.toString('base64') },
    database, directory: process.cwd(), installationPool: pool, queue, subscribe: postgresOutboxSubscriber(url),
    realtime: postgresRealtimeSubscriber(url), closeInfrastructure: () => queue.close(),
    hookLogger,
    http: {
      hostname: '127.0.0.1', port: 0,
      adminDirectory: fileURLToPath(new URL('../../../apps/admin/dist/', import.meta.url)),
      browserDirectory: fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)),
    },
  })
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('uses the saved installation origin for new realtime connections without a restart', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const secret = Buffer.alloc(32, 57)
    const { database, cookie } = await seedRealtimeForm(pool, secret)
    const warn = vi.fn<HookLogger['warn']>()
    const gateway = await startGateway(pool, url, database, secret, { warn, error() {} })
    try {
      const port = gateway.address?.port ?? expect.unreachable('API listener missing')
      const bootstrap = connectRealtime(port, cookie, origin)
      await bootstrap.open()
      bootstrap.socket.close()

      const installedOrigin = 'https://installed.example.test'
      await pool.query('INSERT INTO core.installation_settings (public_url) VALUES ($1)', [installedOrigin])
      const installed = connectRealtime(port, cookie, installedOrigin)
      await installed.open()
      installed.send({ t: 'watchNotifications' })
      await installed.receive('notificationsChanged').toEqual({ t: 'notificationsChanged' })
      installed.socket.send('{"t":"private-invalid-frame"}')
      await once(installed.socket, 'close', { signal: AbortSignal.timeout(5_000) })

      for (const rejectedOrigin of [origin, 'https://other.example.test']) {
        const rejected = connectRealtime(port, cookie, rejectedOrigin)
        await once(rejected.socket, 'error', { signal: AbortSignal.timeout(5_000) })
      }
      const denied = [{ operationId: 'openRealtime', reason: 'origin' }, 'Realtime access denied']
      expect(warn.mock.calls.filter(([fields]) => fields.operationId === 'openRealtime')).toEqual([
        [{ operationId: 'openRealtime', reason: 'invalid_message' }, 'Realtime message rejected'], denied, denied,
      ])
    } finally { await gateway.stop() }
  })
}, 25_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('delivers committed draft revisions between independent API gateways', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const secret = Buffer.alloc(32, 56)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, secret)
    await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'forms:comment') WHERE tenant_id = $1 AND id = $2",
      [tenantId, roleId])
    const first = await startGateway(pool, url, database, secret)
    try {
      const second = await startGateway(pool, url, database, secret)
      try {
        const firstPort = first.address?.port ?? expect.unreachable('First API listener missing')
        const secondPort = second.address?.port ?? expect.unreachable('Second API listener missing')
        const editor = connectRealtime(firstPort, cookie, origin)
        const viewer = connectRealtime(secondPort, cookie, origin)
        await Promise.all([editor.open(), viewer.open()])
        const denied = connectRealtime(firstPort, cookie, 'https://other.example.test')
        await once(denied.socket, 'error', { signal: AbortSignal.timeout(5_000) })
        const missing = connectRealtime(firstPort, '', origin)
        await once(missing.socket, 'error', { signal: AbortSignal.timeout(5_000) })
        editor.send({ t: 'join', formId, sinceRev: 0 })
        viewer.send({ t: 'join', formId, sinceRev: 0 })
        await editor.receive('joined').toMatchObject({ rev: 0, missed: [] })
        await viewer.receive('joined').toMatchObject({ rev: 0, missed: [] })
        const spectator = connectRealtime(secondPort, cookie, origin)
        await spectator.open()
        const unsolicited: string[] = []
        spectator.socket.addEventListener('message', ({ data }) => {
          const parsed = parseRealtimeServerFrame(data)
          if (parsed.success && parsed.data.t === 'comment') unsolicited.push(parsed.data.commentId)
        })
        try {
          const transport = createHttpBuilderTransport({ tenantId, formId, csrfToken: () => csrfToken, fetch(input, init) {
            const headers = new Headers(init?.headers)
            headers.set('origin', origin)
            headers.set('cookie', cookie)
            return fetch(new URL(String(input), `http://127.0.0.1:${firstPort}`), { ...init, headers })
          } })
          const signal = AbortSignal.timeout(8_000)
          const created = await transport.createComment({ body: 'Review the form' }, 'realtime-comment', signal)
          if (!created.success) expect.unreachable(JSON.stringify(created.error))
          const commentId = created.data.id
          const frame = { t: 'comment', formId, commentId } as const
          await editor.receive('comment').toEqual(frame)
          await viewer.receive('comment').toEqual(frame)
          spectator.send({ t: 'ping' })
          await spectator.receive('pong').toEqual({ t: 'pong' })
          expect(unsolicited).toEqual([])
          await expect(transport.listComments({}, signal)).resolves.toMatchObject({ success: true,
            data: { items: [{ id: commentId, body: 'Review the form' }] } })
          await expect(transport.getDraft(signal)).resolves.toMatchObject({ success: true, data: { rev: 0 } })
        } finally { spectator.socket.close() }
        const allowed = newId('nd')
        const selections = [...Array.from({ length: 9 }, () => newId('nd')), allowed, newId('nd')]
        for (const id of selections) editor.send({ t: 'presence', formId, selection: [id], view: 'logic' })
        editor.send({ t: 'ping' })
        await editor.receive('pong').toEqual({ t: 'pong' })
        await viewer.receive('presence', message => message.members.some(member => member.selection.includes(allowed))).toMatchObject({
          members: expect.arrayContaining([expect.objectContaining({ displayName: 'Editor', selection: [allowed] })]),
        })
        editor.send({ t: 'tx', formId, baseRev: 0, tx: { txId: 'ws-edit', source: 'user',
          ops: [{ opId: 'ws-op', op: { kind: 'form.set', path: ['print', 'showQr'], value: true } }],
        } })
        await editor.receive('ack').toMatchObject({ txId: 'ws-edit', receipt: { rev: 1 } })
        await editor.receive('ops').toMatchObject({ formId, rev: 1 })
        await viewer.receive('ops').toMatchObject({ formId, rev: 1, items: [{ rev: 1, txId: 'ws-edit', opId: 'ws-op' }] })
        viewer.socket.close()
        const resumed = connectRealtime(secondPort, cookie, origin)
        await resumed.open()
        resumed.send({ t: 'join', formId, sinceRev: 0 })
        await resumed.receive('joined').toMatchObject({ rev: 1, missed: [{ rev: 1, opId: 'ws-op' }] })

        const txId = 'retry-through-http'
        let httpPosts = 0
        const transport = createWebSocketBuilderTransport({ tenantId, formId, csrfToken: () => csrfToken,
          fetch(input, init) {
            if (init?.method === 'POST') httpPosts++
            const headers = new Headers(init?.headers)
            headers.set('origin', origin)
            headers.set('cookie', cookie)
            return fetch(new URL(String(input), `http://127.0.0.1:${firstPort}`), { ...init, headers })
          },
          createSocket() {
            const socket = new WebSocket(`ws://127.0.0.1:${firstPort}/api/v1/realtime`, { headers: { origin, cookie } })
            socket.addEventListener('message', ({ data }) => {
              const frame = parseRealtimeServerFrame(data)
              if (!frame.success || frame.data.t !== 'ack' || frame.data.txId !== txId) return
              socket.onmessage = null
              socket.close()
            })
            return socket
          },
        })
        const disconnect = transport.subscribe?.(() => {})
        try {
          const signal = AbortSignal.timeout(8_000)
          await expect(transport.getOps(1, signal)).resolves.toMatchObject({ success: true })
          await expect.poll(() => transport.getPresence().length).toBeGreaterThan(0)
          await expect(transport.submit({ txId, baseRev: 1, source: 'user',
            ops: [{ opId: 'retry-op', op: { kind: 'form.set', path: ['print', 'showQr'], value: false } }],
          }, signal)).resolves.toMatchObject({ success: true, data: { rev: 2, applied: [{ txId, opId: 'retry-op', rev: 2 }] } })
          expect(httpPosts).toBe(1)
          expect(await pool.query('SELECT count(*)::text AS count FROM core.form_ops WHERE tenant_id = $1 AND form_id = $2 AND tx_id = $3',
            [tenantId, formId, txId])).toEqual([{ count: '1' }])
        } finally { disconnect?.() }

        await pool.query("UPDATE core.roles SET permissions = ARRAY['forms:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        resumed.send({ t: 'tx', formId, baseRev: 2, tx: { txId: 'denied', source: 'user',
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

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('notifies authorized inboxes of committed responses across API gateways and catches up on reconnect', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const secret = Buffer.alloc(32, 57)
    const { database, tenantId, formId, roleId, cookie } = await seedRealtimeForm(pool, secret)
    const versionId = newId('fv')
    const base = emptySchema('en')
    const schema = { ...base, settings: { ...base.settings, antiAbuse: { ...base.settings.antiAbuse, honeypot: false } } }
    await pool.query(`
      INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'current','{}',0,'fixture')
    `, [versionId, tenantId, formId, schema])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
    const location = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'realtime-form' })
      ?? expect.unreachable('Expected the published form link')
    const first = await startGateway(pool, url, database, secret)
    try {
      const second = await startGateway(pool, url, database, secret)
      try {
        const writerPort = first.address?.port ?? expect.unreachable('Writer API listener missing')
        const readerPort = second.address?.port ?? expect.unreachable('Reader API listener missing')
        const inbox = connectRealtime(readerPort, cookie, origin)
        const watch = { t: 'watchResponses', formId } as const
        await inbox.open()
        inbox.send(watch)
        await inbox.receive('error').toMatchObject({ formId, code: 'auth.forbidden' })
        const grantId = newId('grt')
        await pool.query(`
          INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
          SELECT $3, tenant_id, workspace_id, 'role', $4, ARRAY['submissions:read']
          FROM core.forms WHERE tenant_id = $1 AND id = $2
        `, [tenantId, formId, grantId, roleId])
        inbox.send(watch)
        await inbox.receive('responsesChanged').toEqual({ t: 'responsesChanged', formId, latestNumber: 0 })

        async function respond() {
          const started = await startRespondentSession({
            database, location, expectedVersionId: versionId, now: new Date(), requestedLocale: null, acceptLanguage: null,
          })
          if (started.kind !== 'started') return expect.unreachable('Expected a started respondent session')
          const response = await fetch(`http://127.0.0.1:${writerPort}/api/public/v1/sessions/${started.session.id}/submit`, {
            method: 'POST', headers: { authorization: 'Bearer ' + started.token, 'content-type': 'application/json' },
            body: JSON.stringify({ values: {}, visitedPages: [], clientDurationMs: 2000 }),
          })
          const body: unknown = await response.json()
          expect(response.status, JSON.stringify(body)).toBe(200)
          return body
        }

        expect(await respond()).toMatchObject({ number: 1 })
        await inbox.receive('responsesChanged', item => item.latestNumber === 1).toEqual({ t: 'responsesChanged', formId, latestNumber: 1 })
        inbox.socket.close()
        expect(await respond()).toMatchObject({ number: 2 })
        const resumed = connectRealtime(readerPort, cookie, origin)
        await resumed.open()
        resumed.send(watch)
        await resumed.receive('responsesChanged').toEqual({ t: 'responsesChanged', formId, latestNumber: 2 })
        const list = await fetch(`http://127.0.0.1:${readerPort}/api/v1/forms/${formId}/submissions?limit=1`, { headers: { cookie, origin } })
        expect(list.status).toBe(200)
        expect(await list.json()).toMatchObject({ latestNumber: 2, items: [{ number: 2 }] })

        await pool.query('UPDATE core.workspace_grants SET revoked_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, grantId])
        expect(await respond()).toMatchObject({ number: 3 })
        await resumed.receive('error').toMatchObject({ formId, code: 'auth.forbidden' })
        resumed.send({ t: 'ping' })
        await resumed.receive('pong').toEqual({ t: 'pong' })
        resumed.socket.close()
      } finally { await second.stop() }
    } finally { await first.stop() }
  })
}, 25_000)


test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('committed notification invalidations only reach the subscribed tenant and member', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const key = Buffer.alloc(32, 58)
    const { database, tenantId, roleId, cookie } = await seedRealtimeForm(pool, key)
    const [target] = await pool.query('SELECT user_id AS id FROM core.memberships WHERE tenant_id = $1 AND role_id = $2', [tenantId, roleId])
    if (typeof target?.id !== 'string') expect.unreachable('Expected the notification recipient')
    const userId = target.id
    const otherMember = newId('usr')
    const otherTenant = newId('tnt')
    const otherRole = newId('rol')
    await pool.query("INSERT INTO core.users (id, email, name) VALUES ($1,'other@example.test','Other member')", [otherMember])
    await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1,'other-tenant','Other tenant','active','realtime-test')", [otherTenant])
    await pool.query("INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1,$2,'editor','Editor', ARRAY['forms:read'])", [otherRole, otherTenant])
    await pool.query("INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1,$2,$3,$4,'active'), ($5,$6,$7,$8,'active')",
      [newId('mem'), tenantId, otherMember, roleId, newId('mem'), otherTenant, userId, otherRole])
    const sessions = createIdentitySessions(database, { masterKey: key })
    async function sessionCookie(id: string, selectedTenant: string) {
      const session = await sessions.issue(id, { mfaSatisfied: false })
      await sessions.switchTenant(session, selectedTenant)
      return sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
    }
    const server = await startGateway(pool, url, database, key)
    try {
      const port = server.address?.port ?? expect.unreachable('Expected realtime listener')
      const otherCookie = await sessionCookie(otherMember, tenantId)
      const otherTenantCookie = await sessionCookie(userId, otherTenant)
      const connections = [
        connectRealtime(port, cookie, origin),
        connectRealtime(port, cookie, origin),
        connectRealtime(port, otherCookie, origin),
        connectRealtime(port, otherTenantCookie, origin),
      ]
      const [recipient, secondTab, differentMember, differentTenant] = connections
      if (!recipient || !secondTab || !differentMember || !differentTenant) expect.unreachable('Expected four realtime connections')
      try {
        await Promise.all(connections.map(connection => connection.open()))
        const received = connections.map(() => vi.fn())
        for (const [index, connection] of connections.entries()) {
          connection.socket.addEventListener('message', ({ data }) => {
            const frame = parseRealtimeServerFrame(data)
            if (frame.success && frame.data.t === 'notificationsChanged') received[index]?.(frame.data)
          })
          connection.send({ t: 'watchNotifications' })
        }
        await Promise.all(connections.map(connection => connection.receive('notificationsChanged').toEqual({ t: 'notificationsChanged' })))
        await database.withTenant(tenantId, async tx => {
          await tx.query("SELECT pg_catalog.pg_notify('wf_notifications', $1)", [tenantId + ':' + userId])
          recipient.send({ t: 'ping' })
          await recipient.receive('pong').toEqual({ t: 'pong' })
          expect(received[0]).toHaveBeenCalledTimes(1)
        })
        await vi.waitFor(() => {
          expect(received[0]).toHaveBeenCalledTimes(2)
          expect(received[1]).toHaveBeenCalledTimes(2)
        })
        expect(received[2]).toHaveBeenCalledTimes(1)
        expect(received[3]).toHaveBeenCalledTimes(1)
      } finally { for (const connection of connections) connection.socket.close() }
    } finally { await server.stop() }
  })
}, 20_000)
