import { appendAudit, createIdentitySessions, createWrongformKernel, runCoreMigrations } from '@wrongform/kernel'
import { createAuditVerificationRoute, createHttpApp, createSessionAuthenticator } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('verifies audit sequence ranges with current tenant permissions', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 83)
    const { database, tenantId, roleId, cookie } = await seedRealtimeForm(pool, masterKey)
    const record = { tenantId, actor: { type: 'system', id: null }, subject: { type: 'workspace', id: null },
      action: 'workspace.updated', data: {} }
    for (let count = 0; count < 3; count++) await appendAudit(pool, record)

    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const authorization = kernel.authorization ?? expect.unreachable('Expected fixture authorization')
      const sessions = createIdentitySessions(database, { masterKey })
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions: authorization.resolvePermissions }) },
        routes: [createAuditVerificationRoute(kernel)],
      })
      const verify = (query = '', authenticated = true) => app.fetch(new Request('http://127.0.0.1/api/v1/audit/verify' + query,
        { headers: authenticated ? { cookie } : {} }))
      expect((await verify('', false)).status).toBe(401)
      expect((await verify()).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'audit:read') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])

      for (const query of ['?from=2&to=1', '?from=1&from=1', '?tenantId=outside', '?to=9223372036854775808']) {
        expect((await verify(query)).status).toBe(422)
      }
      const initial = await verify()
      expect(initial.status).toBe(200)
      expect(initial.headers.get('cache-control')).toBe('no-store')
      expect(await initial.json()).toEqual({ from: null, to: null, firstBrokenSeq: null })

      await pool.transaction(async tx => {
        await tx.query('ALTER TABLE core.audit_log DISABLE TRIGGER audit_log_append_only')
        await tx.query("UPDATE core.audit_log SET action = 'fixture' WHERE tenant_id = $1 AND seq = 2", [tenantId])
        await tx.query('ALTER TABLE core.audit_log ENABLE TRIGGER audit_log_append_only')
      })
      expect(await (await verify('?from=2&to=3')).json()).toEqual({ from: '2', to: '3', firstBrokenSeq: '2' })
      expect(await (await verify('?from=3')).json()).toEqual({ from: '3', to: null, firstBrokenSeq: null })
      expect(await (await verify()).json()).toEqual({ from: null, to: null, firstBrokenSeq: '2' })
    } finally { await kernel.stop() }
  })
})
