import { createIdentitySessions, createRateLimiter, createWrongformKernel, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createSessionAuthenticator, createTenantScriptRoutes } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('activates only a valid version and keeps it selected as drafts change', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 63)
    const { database, tenantId, cookie, csrfToken, roleId } = await seedRealtimeForm(pool, masterKey)
    const sessions = createIdentitySessions(database, { masterKey })
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        rateLimiter: createRateLimiter(database, { secret: masterKey }), routes: createTenantScriptRoutes(kernel),
      })
      const base = 'https://forms.example.test/api/v1/tenant/scripts'
      const etag = (response: Response) => response.headers.get('etag') ?? expect.unreachable('Expected a revision')
      const post = (body: object, path = '', tag?: string) => app.fetch(new Request(base + path, {
        method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-wf-csrf': csrfToken, ...(tag && { 'If-Match': tag }) },
        body: JSON.stringify(body),
      }))
      await pool.query("UPDATE core.roles SET permissions = permissions || ARRAY['tenant:manage'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const created = await post({ kind: 'function', name: 'price', source: 'export default value => value' })
      expect(created.status, await created.clone().text()).toBe(201)
      const path = created.headers.get('location')?.slice('/api/v1/tenant/scripts'.length) ?? expect.unreachable('Expected a location')
      const id = path.slice(1)
      const last = await post({ source: 'export default 42' }, path + '/versions', etag(created))
      expect(await last.json()).toMatchObject({ activeVersion: null, latestVersion: 2, status: 'draft' })
      expect((await post({ version: 1 }, path + '/activation', etag(created))).status).toBe(409)
      expect((await post({ version: 9 }, path + '/activation', etag(last))).status).toBe(404)
      const invalid = await post({ version: 2 }, path + '/activation', etag(last))
      expect(invalid.status, await invalid.clone().text()).toBe(422)
      const active = await post({ version: 1 }, path + '/activation', etag(last))
      expect(active.status, await active.clone().text()).toBe(200)
      expect(await active.json()).toMatchObject({ activeVersion: 1, latestVersion: 2, status: 'active' })
      expect(etag(await post({ version: 1 }, path + '/activation', etag(active)))).toBe(etag(active))

      const draft = await post({ source: 'export default value => value * 2' }, path + '/versions', etag(active))
      expect(await draft.json()).toMatchObject({ activeVersion: 1, latestVersion: 3, status: 'active' })
      const updated = await post({ version: 3 }, path + '/activation', etag(draft))
      expect(await updated.json()).toMatchObject({ activeVersion: 3, latestVersion: 3, status: 'active' })
      await expect(pool.query('UPDATE core.tenant_scripts SET active_version = 42 WHERE tenant_id = $1 AND id = $2', [tenantId, id]))
        .rejects.toMatchObject({ code: '23503' })
      expect(await pool.query("SELECT data FROM core.audit_log WHERE tenant_id = $1 AND subject_id = $2 AND action = 'tenant.script_activated' ORDER BY seq", [tenantId, id]))
        .toEqual([{ data: { kind: 'function', version: 1 } }, { data: { kind: 'function', version: 3 } }])
    } finally { await kernel.stop() }
  })
})
