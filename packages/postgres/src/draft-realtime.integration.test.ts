import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { MAX_REALTIME_MESSAGE_BYTES } from '@wrongform/builder-core'
import { newId, runCoreMigrations } from '@wrongform/kernel'
import { startConfiguredServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { connectRealtime, seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber, postgresRealtimeSubscriber } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://builder.example.test'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('delivers committed draft revisions between independent API gateways', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const secret = Buffer.alloc(32, 56)
    const { database, tenantId, formId, roleId, cookie } = await seedRealtimeForm(pool, secret)
    const start = () => {
      const queue = new PostgresJobQueue(url, () => {})
      return startConfiguredServer({
        config: { publicUrl: origin, mode: 'api', database: { url }, storage: { default: 'local' }, masterKey: secret.toString('base64') },
        database, directory: process.cwd(), installationPool: pool, queue, subscribe: postgresOutboxSubscriber(url),
        realtime: postgresRealtimeSubscriber(url), closeInfrastructure: () => queue.close(),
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
