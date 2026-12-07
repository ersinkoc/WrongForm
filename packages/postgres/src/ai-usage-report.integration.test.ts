import { fileURLToPath } from 'node:url'
import { chromium, expect as browserExpect } from '@playwright/test'
import { aiUsageReportSchema, createIdentitySessions, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { createAiSettingsRoutes, createHttpApp, createPluginAssets, createSessionAuthenticator, createSessionManagementRoutes,
  loadAdminSpa, loadBrowserAssets, startServer } from '@wrongform/server'
import type { HttpAppOptions } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const totals = { attempts: '3', reportedAttempts: '2', pricedAttempts: '1', inputTokens: '18', outputTokens: '9', costMicros: '53' }

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('reports settled monthly AI usage by feature, model, and UTC date for the selected organization', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId, roleId, cookie } = await seedRealtimeForm(pool, masterKey)
    const setPermissions = (permissions: string[]) => pool.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2',
      [tenantId, roleId, permissions])
    await setPermissions(['tenant:read'])
    const other = newId('tnt')
    await pool.query("INSERT INTO core.tenants (id, name, slug, status, plan_id) VALUES ($1,'Other','other-usage','active','realtime-test')", [other])
    await pool.query(`INSERT INTO core.ai_usage (
      id, tenant_id, feature, provider, model, request_id, period, reserved_input_tokens, reserved_output_tokens,
      input_tokens, output_tokens, cost_micros, status, usage_reported, priced, created_at
    ) VALUES
      ($1,$7,'builder.generate','fixture-ai/chat','forms','success','2026-01',21,10,14,8,53,'completed',true,true,'2026-01-08T01:20:00+02:00'),
      ($2,$7,'builder.generate','fixture-ai/chat','fallback','retry','2026-01',21,10,4,1,0,'failed',true,false,'2026-01-07T04:30:00Z'),
      ($3,$7,'builder.chat','fixture-ai/chat','forms','disconnect','2026-01',21,10,0,0,0,'cancelled',false,false,'2026-01-08T00:10:00Z'),
      ($4,$7,'builder.chat','fixture-ai/chat','forms','active','2026-01',21,10,0,0,0,'reserved',false,false,'2026-01-08T00:20:00Z'),
      ($5,$7,'builder.chat','fixture-ai/chat','forms','february','2026-02',21,10,14,8,900,'completed',true,true,'2026-02-01T00:20:00Z'),
      ($6,$8,'builder.chat','other-ai/chat','foreign','other','2026-01',21,10,14,8,900,'completed',true,true,'2026-01-08T00:20:00Z')
    `, [...Array.from({ length: 6 }, () => newId('aiu')), tenantId, other])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const sessions = createIdentitySessions(database, { masterKey })
      const options = {
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [...createAiSettingsRoutes(kernel), ...createSessionManagementRoutes({ sessions, resolvePermissions })],
      } satisfies HttpAppOptions
      const app = createHttpApp(options)
      const path = 'http://127.0.0.1/api/v1/ai/usage/report'
      const report = (query: string, tenant?: string) => app.fetch(new Request(path + query, {
        headers: { cookie, ...(tenant && { 'X-WF-Tenant': tenant }) },
      }))
      const jan = '?period=2026-01'
      const features = await report(jan)
      expect(features.status).toBe(200)
      expect(await features.json()).toMatchObject({ period: '2026-01', group: 'feature', total: totals, truncated: false, rows: [
        { key: 'builder.generate', model: null, attempts: '2', outputTokens: '9' },
        { key: 'builder.chat', model: null, attempts: '1', outputTokens: '0' },
      ] })
      const byDay = await report(jan + '&group=day')
      expect(await byDay.json()).toMatchObject({ group: 'day', total: totals, rows: [
        { key: '2026-01-07', attempts: '2', costMicros: '53' }, { key: '2026-01-08', attempts: '1', costMicros: '0' },
      ] })
      const byModel = await report(jan + '&group=model')
      expect(await byModel.json()).toMatchObject({ group: 'model', total: totals, rows: [
        { key: 'fixture-ai/chat', model: 'forms', costMicros: '53', pricedAttempts: '1', attempts: '2' },
        { key: 'fixture-ai/chat', model: 'fallback', costMicros: '0', pricedAttempts: '0', attempts: '1' },
      ] })
      expect(await (await report('?period=2026-02')).json()).toMatchObject({ total: { attempts: '1', costMicros: '900' } })
      expect(await (await report('?period=2026-03')).json()).toMatchObject({ total: { attempts: '0', costMicros: '0' }, rows: [] })
      await pool.query(`INSERT INTO core.ai_usage (
        id, tenant_id, feature, provider, model, request_id, period, reserved_input_tokens, reserved_output_tokens, status
      ) SELECT 'fixture-' || n, $1, 'builder.chat', 'fixture-ai/chat', 'model-' || n, 'request-' || n, '2026-03', 1, 1, 'failed'
      FROM generate_series(1, 101) AS model(n)`, [tenantId])
      const capped = aiUsageReportSchema.parse(await (await report('?period=2026-03&group=model')).json())
      expect(capped).toMatchObject({ truncated: true, total: { attempts: '101' } })
      expect(capped.rows).toHaveLength(100)
      expect((await report('?period=2026-13')).status).toBe(422)
      expect((await report(jan + '&group=account')).status).toBe(422)
      expect((await report(jan, other)).status).toBe(409)
      await setPermissions([])
      expect((await report(jan)).status).toBe(403)
      await setPermissions(['tenant:read'])
      const browserFiles = await loadBrowserAssets(fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)))
      const assets = createPluginAssets({ kernel, sharedModules: browserFiles.modules, sharedIntegrity: browserFiles.integrity })
      const adminSpa = await loadAdminSpa(fileURLToPath(new URL('../../../apps/admin/dist/', import.meta.url)), assets)
      const server = await startServer({
        mode: 'api', kernel, async closeInfrastructure() {},
        http: { app: createHttpApp({ ...options, adminSpa, routes: [...options.routes, browserFiles.route, assets.route] }), hostname: '127.0.0.1', port: 0 },
      })
      try {
        const origin = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Expected admin listener')}`
        await checkReportScreen(origin, cookie)
      } finally { await server.stop() }
    } finally { await kernel.stop() }
  })
}, 60_000)

async function checkReportScreen(origin: string, cookie: string) {
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ locale: 'en-US', viewport: { width: 390, height: 844 } })
    await context.addCookies(cookie.split('; ').map(part => {
      const separator = part.indexOf('=')
      return { name: part.slice(0, separator), value: part.slice(separator + 1), url: origin }
    }))
    const page = await context.newPage()
    const failures: Error[] = []
    page.on('pageerror', error => failures.push(error))
    await page.goto(origin + '/admin/settings/ai')
    await page.getByRole('link', { name: 'View usage report' }).click()
    await browserExpect(page.getByRole('heading', { name: 'AI usage', exact: true })).toBeVisible()
    const month = page.getByLabel('Month (UTC)')
    await month.fill('2026-01')
    const table = page.getByRole('table', { name: 'Usage breakdown' })
    await browserExpect(table.getByRole('rowheader', { name: 'Form generation' })).toBeVisible()
    await browserExpect(page.getByText('18 input · 9 output')).toBeVisible()
    await browserExpect(page.getByText('1 with known pricing')).toBeVisible()
    await browserExpect(table.getByText('$0.000053', { exact: true })).toBeVisible()
    const byFeature = page.getByRole('tab', { name: 'Feature', exact: true })
    await byFeature.press('ArrowRight')
    await browserExpect(table.getByRole('rowheader', { name: /forms.*fixture-ai\/chat/su })).toBeVisible()
    await page.getByRole('tab', { name: 'Day', exact: true }).click()
    await browserExpect(table.getByRole('rowheader', { name: 'Jan 7, 2026' })).toBeVisible()
    expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
    expect(failures).toEqual([])
  } finally { await browser.close() }
}
