import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createSessionAuthenticator, createTenantRetentionPolicyRoutes } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('saves an organization retention minimum with a current ETag and one audit entry per change', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 63)
    const { database, tenantId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const foreign = newId('tnt')
    await pool.query(`INSERT INTO core.tenants (id, slug, name, plan_id, status, response_retention_min_days)
      VALUES ($1,'other-retention','Other retention','realtime-test','active',25)`, [foreign])
    const setPermissions = (permissions: readonly string[]) => pool.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2',
      [tenantId, roleId, permissions])
    await setPermissions(['tenant:manage'])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const sessions = createIdentitySessions(database, { masterKey })
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected the organization authorizer')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: createTenantRetentionPolicyRoutes(kernel, 365),
      })
      const url = 'http://127.0.0.1/api/v1/tenant/retention-policy'
      const get = () => app.fetch(new Request(url, { headers: { cookie } }))
      const update = (minimumDays: number | null, etag: string) => app.fetch(new Request(url, { method: 'PUT',
        headers: { cookie, 'If-Match': etag, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ minimumDays }),
      }))
      const tag = (response: Response) => response.headers.get('etag') ?? expect.unreachable('Expected a retention policy ETag')
      const starting = await get()
      expect(starting.headers.get('cache-control')).toBe('no-store')
      expect(await starting.json()).toEqual({ minimumDays: null, maximumNewRuleDays: 365 })
      const rejected = await update(366, tag(starting))
      expect(rejected.ok).toBe(false)
      expect(await rejected.json()).toMatchObject({ code: 'validation.response_retention_policy_limit' })
      const simultaneous = await Promise.all([update(365, tag(starting)), update(365, tag(starting))])
      expect(simultaneous.map(result => result.status).sort()).toEqual([200, 409])
      const saved = simultaneous.find(result => result.ok) ?? expect.unreachable('Expected one successful update')
      expect(await saved.json()).toEqual({ minimumDays: 365, maximumNewRuleDays: 365 })
      expect(tag(saved)).not.toBe(tag(starting))
      const stale = await update(30, tag(starting))
      expect(stale.status).toBe(409)
      expect(tag(await update(365, tag(saved)))).toBe(tag(saved))
      expect((await update(0, tag(saved))).ok).toBe(false)
      const cleared = await update(null, tag(saved))
      expect(cleared.status).toBe(200)
      expect(await cleared.json()).toEqual({ minimumDays: null, maximumNewRuleDays: 365 })
      const audit = await pool.query(`SELECT data FROM core.audit_log WHERE tenant_id = $1
        AND action = 'tenant.response_retention_policy_updated' ORDER BY seq`, [tenantId])
      expect(audit).toEqual([{ data: { previousMinimumDays: null, minimumDays: 365 } }, { data: { previousMinimumDays: 365, minimumDays: null } }])
      expect(await pool.query('SELECT response_retention_min_days::int AS days FROM core.tenants WHERE id = $1', [foreign])).toEqual([{ days: 25 }])
      await setPermissions(['gdpr:manage'])
      expect((await get()).status).toBe(403)
      expect((await update(7, tag(cleared))).status).toBe(403)
    } finally { await kernel.stop() }
  })
}, 25_000)
