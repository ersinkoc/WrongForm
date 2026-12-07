import { fileURLToPath } from 'node:url'
import { chromium, expect as browserExpect } from '@playwright/test'
import { createIdentitySessions, createWrongformKernel, newId, platformAiUsageReportSchema, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createPlatformAiUsageRoute, createPlatformAuthenticator, createPluginAssets, createSessionAuthenticator,
  createSessionManagementRoutes, loadAdminSpa, loadBrowserAssets, sessionCookies, startServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const totals = { attempts: '2', reportedAttempts: '2', pricedAttempts: '1', inputTokens: '32', outputTokens: '14', costMicros: '850' }

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('reports settled AI usage across organizations only to a verified platform session', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const adminId = newId('usr')
    const memberId = newId('usr')
    const [primary, archived, empty] = [newId('tnt'), newId('tnt'), newId('tnt')].sort()
    if (!primary || !archived || !empty) throw new Error('Expected three organization identifiers')
    await pool.query(`INSERT INTO core.plans (id, name, limits) VALUES ('platform-usage', 'AI fixture', '{}')`)
    await pool.query(`INSERT INTO core.users (id, name, email, is_platform_admin) VALUES
      ($1,'Platform operator','operator@example.test',true), ($2,'Organization member','member@example.test',false)`, [adminId, memberId])
    await pool.query(`INSERT INTO core.tenants (id, name, slug, status, plan_id) VALUES
      ($1,'Primary team','primary-ai','active','platform-usage'), ($2,'Previous team','archived-ai','suspended','platform-usage'),
      ($3,'No model usage','empty-ai','active','platform-usage')`, [primary, archived, empty])
    await pool.query(`INSERT INTO core.ai_usage (
      id, tenant_id, feature, provider, model, request_id, period, reserved_input_tokens, reserved_output_tokens,
      input_tokens, output_tokens, cost_micros, status, usage_reported, priced
    ) VALUES
      ($1,$5,'builder.generate','fixture-ai/chat','forms','known','2026-01',21,10,14,8,850,'completed',true,true),
      ($2,$6,'builder.chat','fixture-ai/chat','fallback','retry','2026-01',24,10,18,6,0,'failed',true,false),
      ($3,$5,'builder.chat','fixture-ai/chat','forms','active','2026-01',21,10,0,0,0,'reserved',false,false),
      ($4,$5,'builder.chat','fixture-ai/chat','forms','february','2026-02',21,10,14,8,900,'completed',true,true)
    `, [...Array.from({ length: 4 }, () => newId('aiu')), primary, archived])

    const database = identityDatabase(pool, ['tenancy'])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const sessions = createIdentitySessions(database, { masterKey: Buffer.alloc(32, 54), mfaRequiredForPlatformAdmins: false })
      const verified = await sessions.issue(adminId, { mfaSatisfied: true })
      const pending = await sessions.issue(adminId, { mfaSatisfied: false })
      const member = await sessions.issue(memberId, { mfaSatisfied: true })
      const cookies = (session: typeof verified) => sessionCookies(session).map(value => value.split(';', 1)[0] ?? '').join('; ')
      const files = await loadBrowserAssets(fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)))
      const assets = createPluginAssets({ kernel, sharedModules: files.modules, sharedIntegrity: files.integrity })
      const adminSpa = await loadAdminSpa(fileURLToPath(new URL('../../../apps/admin/dist/', import.meta.url)), assets)
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true }, adminSpa,
        security: { requests: kernel.requests, authenticatePlatform: createPlatformAuthenticator({ sessions }),
          authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [createPlatformAiUsageRoute(database, kernel), ...createSessionManagementRoutes({ sessions, resolvePermissions }), files.route, assets.route],
      })
      const path = 'http://127.0.0.1/api/platform/v1/ai/usage'
      const report = (query: string, session?: typeof verified) => app.fetch(new Request(path + query, {
        ...(session && { headers: { cookie: cookies(session) } }),
      }))
      const jan = '?period=2026-01&limit=1'
      expect((await report(jan)).status).toBe(401)
      expect((await report(jan, pending)).status).toBe(403)
      expect((await report(jan, member)).status).toBe(403)
      const allowed = await report(jan, verified)
      expect(allowed.status).toBe(200)
      expect(allowed.headers.get('cache-control')).toBe('no-store')
      const first = platformAiUsageReportSchema.parse(await allowed.json())
      expect(first).toMatchObject({ period: '2026-01', total: totals, items: [{ id: primary, name: 'Primary team', costMicros: '850' }] })
      const cursor = first.nextCursor ?? expect.unreachable('Expected organization cursor')
      const second = platformAiUsageReportSchema.parse(await (await report(jan + '&cursor=' + cursor, verified)).json())
      expect(second).toMatchObject({ period: '2026-01', total: totals, items: [{ id: archived, name: 'Previous team', reportedAttempts: '1' }], nextCursor: null })
      expect((await report('?period=2026-02&cursor=' + cursor, verified)).status).toBe(422)
      expect(await (await report('?period=2026-02', verified)).json()).toMatchObject({ total: { costMicros: '900' }, items: [{ id: primary }] })
      expect(await (await report('?period=2026-03', verified)).json()).toMatchObject({ total: { attempts: '0' }, items: [] })

      const server = await startServer({ mode: 'api', kernel, async closeInfrastructure() {}, http: { app, hostname: '127.0.0.1', port: 0 } })
      try {
        const origin = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Expected browser listener')}`
        await checkPlatformUsage(origin, cookies(verified))
      } finally { await server.stop() }
    } finally { await kernel.stop() }
  })
}, 60_000)

async function checkPlatformUsage(origin: string, cookie: string) {
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ locale: 'en-US', viewport: { width: 390, height: 844 } })
    await context.addCookies(cookie.split('; ').map(part => {
      const separator = part.indexOf('=')
      return { name: part.slice(0, separator), value: part.slice(separator + 1), url: origin }
    }))
    const page = await context.newPage()
    const failures: Error[] = []
    page.on('pageerror', failure => failures.push(failure))
    await page.goto(origin + '/admin/platform/ai/usage')
    await browserExpect(page.getByRole('heading', { name: 'Platform AI usage' })).toBeVisible()
    await page.getByLabel('Month (UTC)').fill('2026-01')
    const table = page.getByRole('table', { name: 'Usage by organization' })
    await browserExpect(table.getByRole('rowheader', { name: 'Primary team' })).toBeVisible()
    await browserExpect(table.getByRole('rowheader', { name: 'Previous team' })).toBeVisible()
    await browserExpect(table.getByRole('rowheader', { name: 'No model usage' })).toHaveCount(0)
    await browserExpect(page.getByText('32 input · 14 output')).toBeVisible()
    expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
    expect(failures).toEqual([])
  } finally { await browser.close() }
}
