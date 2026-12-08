import { createIdentitySessions, createRateLimiter, createWrongformKernel, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createSessionAuthenticator, createTenantScriptRoutes } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('previews scratch JSON under the organization session and rate limits without saving a version', async () => {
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
      const input = {
        source: 'export default (value, ctx) => ({ total: ctx.round(value.total, 2), locale: ctx.locale })',
        inputJson: '{"total":5.678}', locale: 'tr',
      }
      const preview = (value: typeof input, csrf = csrfToken) => app.fetch(new Request('https://forms.example.test/api/v1/tenant/scripts/preview', {
        method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-wf-csrf': csrf }, body: JSON.stringify(value),
      }))
      expect((await preview(input)).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = permissions || ARRAY['tenant:manage'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      expect((await preview(input, 'invalid')).status).toBe(403)
      expect((await preview({ ...input, inputJson: '"' + 'ş'.repeat(32_768) + '"' })).status).toBe(422)
      const accepted = await preview(input)
      expect(accepted.status, await accepted.clone().text()).toBe(200)
      expect(accepted.headers.get('cache-control')).toBe('no-store')
      expect(await accepted.json()).toEqual({ ok: true, outputJson: '{"total":5.68,"locale":"tr"}' })
      expect(await (await preview({ ...input, inputJson: '{' })).json()).toEqual({ ok: false, code: 'invalid_input' })
      expect(await (await preview({ ...input, source: 'export default () => { throw new Error("private-example") }' })).json())
        .toEqual({ ok: false, code: 'execution_failed' })
      for (let count = 0; count < 7; count += 1) expect((await preview(input)).status).toBe(200)
      expect((await preview(input)).status).toBe(429)
      expect(await pool.query('SELECT id FROM core.tenant_scripts WHERE tenant_id = $1', [tenantId])).toEqual([])
      expect(await pool.query("SELECT action FROM core.audit_log WHERE tenant_id = $1 AND action LIKE 'tenant.script%'", [tenantId])).toEqual([])
    } finally { await kernel.stop() }
  })
})
