import { appendAudit, createIdentitySessions, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { createAuditChecksRoute, createHttpApp, createNightlyAuditCheck, createPlatformAuthenticator, sessionCookies, startNightlyAuditWorker } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('schedules audit verification and exposes only the latest platform findings', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const tenantId = newId('tnt')
    const administrator = newId('usr')
    const regular = newId('usr')
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('audit-fixture','Audit fixture','{}')")
    await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1,'audit-fixture','Audit fixture','active','audit-fixture')",
      [tenantId])
    await pool.query(`INSERT INTO core.users (id, name, email, is_platform_admin) VALUES
      ($1,'Platform','audit-admin@example.test',true), ($2,'Account','audit-member@example.test',false)`, [administrator, regular])
    const audit = { tenantId, actor: { type: 'system', id: null }, subject: { type: 'workspace', id: null },
      action: 'workspace.updated', data: {} }
    await appendAudit(pool, audit)
    await appendAudit(pool, { ...audit, tenantId: null })

    const database = identityDatabase(pool, ['audit'])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    const queue = new PostgresJobQueue(url, () => {})
    try {
      await queue.start()
      const stop = await startNightlyAuditWorker(queue, database)
      try {
        expect(await pool.query("SELECT cron FROM pgboss.schedule WHERE name = 'core.audit.verify'")).toEqual([{ cron: '15 2 * * *' }])
      } finally { await stop() }

      const sessions = createIdentitySessions(database, { masterKey: Buffer.alloc(32, 99) })
      const [platform, user] = await Promise.all([
        sessions.issue(administrator, { mfaSatisfied: true }), sessions.issue(regular, { mfaSatisfied: false }),
      ])
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticatePlatform: createPlatformAuthenticator({ sessions }) },
        routes: [createAuditChecksRoute(database)],
      })
      const view = (session?: typeof platform) => app.fetch(new Request('http://127.0.0.1/api/platform/v1/audit-checks',
        { headers: session ? { cookie: sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ') } : {} }))
      expect((await view()).status).toBe(401)
      expect((await view(user)).status).toBe(403)
      expect(await (await view(platform)).json()).toEqual({ checkedAt: null, scopes: 0, issueCount: 0, firstIssue: null })

      const check = createNightlyAuditCheck(database)
      const signal = new AbortController().signal
      const first = new Date('2026-04-04T02:15:00Z')
      const next = new Date('2026-04-05T02:15:00Z')
      await check(first, signal)
      expect(await (await view(platform)).json()).toEqual({ checkedAt: first.toISOString(), scopes: 2, issueCount: 0, firstIssue: null })

      const setFixtureAction = (action: string) => pool.transaction(async tx => {
        await tx.query('ALTER TABLE core.audit_log DISABLE TRIGGER audit_log_append_only')
        await tx.query('UPDATE core.audit_log SET action = $2 WHERE tenant_id = $1 AND seq = 1', [tenantId, action])
        await tx.query('ALTER TABLE core.audit_log ENABLE TRIGGER audit_log_append_only')
      })
      await setFixtureAction('fixture.changed')
      await check(next, signal)
      await setFixtureAction(audit.action)
      await check(first, signal)
      await check(next, signal)
      const checked = await view(platform)
      expect(checked.headers.get('cache-control')).toBe('no-store')
      expect(await checked.json()).toEqual({ checkedAt: next.toISOString(), scopes: 2, issueCount: 1, firstIssue: { tenantId, firstBrokenSeq: '1' } })

      const stopQueued = await startNightlyAuditWorker(queue, database)
      try {
        const jobId = await queue.send('core.audit.verify', { kind: 'cron' }, { singletonKey: 'fixture' })
        expect(jobId).not.toBeNull()
        await vi.waitFor(async () => {
          expect(await pool.query('SELECT id FROM core.audit_chain_check_runs WHERE id = $1', [jobId])).toEqual([{ id: jobId }])
          expect(await (await view(platform)).json()).toMatchObject({ scopes: 2, issueCount: 0, firstIssue: null })
        }, { timeout: 8_000, interval: 50 })
      } finally { await stopQueued() }
    } finally { await queue.close(); await kernel.stop() }
  })
})
