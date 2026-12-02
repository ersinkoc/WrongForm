import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { chromium, expect as browserExpect } from '@playwright/test'
import { createIdentitySessions, createWrongformKernel, parsePluginManifest, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import {
  createAiSettingsRoutes, createHttpApp, createPluginAssets, createSessionAuthenticator, createSessionManagementRoutes, loadAdminSpa, loadBrowserAssets, startServer,
} from '@wrongform/server'
import type { HttpAppOptions } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const pluginId = 'fixture-ai'
const provider = `${pluginId}/chat`
const selection = { provider, model: 'project-model', fallbackModel: 'project-backup' }
const key = 'fixture-settings-key'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('manages organization AI settings and stores an authorized provider key atomically', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 63)
    const { database, tenantId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const setPermissions = (permissions: readonly string[]) => pool.query(
      'UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, permissions],
    )
    await setPermissions(['tenant:read', 'tenant:manage', 'plugins:manage'])
    await pool.query("UPDATE core.plans SET limits = '{\"aiTokensPerMonth\":8192}' WHERE id = 'realtime-test'")
    await pool.query("UPDATE core.tenants SET settings = '{\"timeZone\":\"Europe/Tallinn\"}' WHERE id = $1", [tenantId])
    await pool.query(`
      INSERT INTO core.plugin_installations (plugin_id, version, status, trust, manifest, approved_permissions)
      VALUES ($1, '1.0.0', 'installed', 'core', $2::jsonb, ARRAY['secrets'])
    `, [pluginId, { displayName: { en: 'Fixture AI' }, secrets: [{ name: 'api-key', scope: 'tenant', label: { en: 'Key' } }] }])
    const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], secretKeys, hookLogger: { warn() {}, error() {} } })
    const sessions = createIdentitySessions(database, { masterKey })
    try {
      kernel.configurations.register(parsePluginManifest({
        id: pluginId, version: '1.0.0', engine: '*', trust: 'core', author: 'WrongForm', license: 'MIT',
        displayName: { en: 'Fixture AI' }, description: { en: 'Provider fixture' }, entries: {}, integrity: {},
        configScope: 'tenant', config: { type: 'object' },
      }), v.strictObject({}))
      const listModels = vi.fn<(configuration: unknown, signal?: AbortSignal) => Promise<readonly { id: string; local: boolean }[]>>()
        .mockResolvedValue([{ id: selection.model, local: false }])
      const chat = vi.fn(async function* () { yield { type: 'done' } as const })
      kernel.registries.aiProviders.registerForReload(pluginId, { name: 'chat', configSchema: v.strictObject({ apiKey: v.string() }), listModels, chat })
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const options = {
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [...createAiSettingsRoutes(kernel), ...createSessionManagementRoutes({ sessions, resolvePermissions })],
      } satisfies HttpAppOptions
      const app = createHttpApp(options)
      const path = 'http://127.0.0.1/api/v1/ai/'
      const header = (response: Response) => response.headers.get('etag') ?? expect.unreachable('Expected AI settings ETag')
      const fetchSettings = () => app.fetch(new Request(path + 'settings', { headers: { cookie } }))
      const connect = (signal?: AbortSignal) => app.fetch(new Request(path + 'connection', {
        method: 'POST', headers: { cookie, 'X-WF-CSRF': csrfToken }, ...(signal && { signal }),
      }))
      const update = (etag: string, input: object) => app.fetch(new Request(path + 'settings', {
        method: 'PATCH', headers: { cookie, 'If-Match': etag, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      }))
      const sample = await fetchSettings()
      expect(sample.status).toBe(200)
      const firstTag = header(sample)
      const first: unknown = await sample.json()
      expect((await connect()).status).toBe(409)
      expect(listModels).not.toHaveBeenCalled()
      expect(first).toMatchObject({
        selection: null, providers: [{ id: provider, pluginId, name: { en: 'Fixture AI' }, active: false, key: 'missing' }],
        usage: { usedTokens: '0', limit: 8192 },
      })
      const { usage: { period } } = v.object({ usage: v.object({ period: v.string() }) }).parse(first)
      const patch = { selection, apiKey: key }
      expect((await update(firstTag, patch)).status).toBe(409)
      await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1, $2, true)', [tenantId, pluginId])
      await setPermissions(['tenant:read', 'tenant:manage'])
      expect((await update(firstTag, patch)).status).toBe(403)
      expect(await kernel.secrets?.get({ tenantId, owner: pluginId, name: 'api-key' })).toBe(null)
      expect(await (await fetchSettings()).json()).toMatchObject({ selection: null })
      await setPermissions(['tenant:read', 'tenant:manage', 'plugins:manage'])
      await pool.query(`INSERT INTO core.usage_counters (tenant_id, period, metric, value)
        VALUES ($1, $2, 'ai_tokens', 31)`, [tenantId, period])
      const saved = await update(firstTag, patch)
      expect(saved.status).toBe(200)
      const savedTag = header(saved)
      expect(savedTag).not.toBe(firstTag)
      const content = await saved.text()
      expect(JSON.parse(content)).toMatchObject({
        selection, providers: [{ id: provider, active: true, key: 'set' }], usage: { period, usedTokens: '31', limit: 8192 },
      })
      expect(content).not.toContain(key)
      expect(await kernel.secrets?.get({ tenantId, owner: pluginId, name: 'api-key' })).toBe(key)
      const connected = await connect()
      expect(connected.status).toBe(200)
      expect(await connected.json()).toEqual({ models: [{ id: selection.model, local: false }], selectedModelAvailable: true })
      expect(listModels).toHaveBeenCalledExactlyOnceWith({ apiKey: key }, expect.any(AbortSignal))
      listModels.mockRejectedValueOnce(new Error(`Unexpected provider response ${key}`))
      const failed = await connect()
      expect(failed.status).toBe(502)
      expect(await failed.text()).not.toContain(key)
      listModels.mockImplementationOnce(() => new Promise(() => {}))
      const controller = new AbortController()
      const cancelled = connect(controller.signal)
      await vi.waitFor(() => expect(listModels).toHaveBeenCalledTimes(3))
      controller.abort()
      expect((await cancelled).status).toBe(502)
      expect(chat).not.toHaveBeenCalled()
      expect(await pool.query('SELECT id FROM core.ai_usage WHERE tenant_id = $1', [tenantId])).toEqual([])
      expect(await (await app.fetch(new Request(path + 'usage', { headers: { cookie } }))).json())
        .toEqual({ period, usedTokens: '31', limit: 8192 })
      expect((await update(firstTag, { selection: null })).status).toBe(409)
      const disabled = await update(savedTag, { selection: null })
      expect(disabled.status).toBe(200)
      expect(await disabled.json()).toMatchObject({ selection: null, providers: [{ id: provider, active: true, key: 'set' }] })
      expect(await pool.query('SELECT settings FROM core.tenants WHERE id = $1', [tenantId]))
        .toEqual([{ settings: { timeZone: 'Europe/Tallinn' } }])
      const audit = await pool.query('SELECT type, payload FROM core.outbox WHERE tenant_id = $1 ORDER BY id', [tenantId])
      expect(audit.map(row => row.type)).toEqual(['plugin.secret_updated', 'tenant.ai_settings_updated', 'tenant.ai_settings_updated'])
      expect(JSON.stringify(audit)).not.toContain(key)

      const shared = await loadBrowserAssets(fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)))
      const assets = createPluginAssets({ kernel, sharedModules: shared.modules, sharedIntegrity: shared.integrity })
      const adminSpa = await loadAdminSpa(fileURLToPath(new URL('../../../apps/admin/dist/', import.meta.url)), assets)
      const server = await startServer({
        mode: 'api', kernel, async closeInfrastructure() {},
        http: { app: createHttpApp({ ...options, adminSpa, routes: [...options.routes, shared.route, assets.route] }), hostname: '127.0.0.1', port: 0 },
      })
      try {
        const base = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing admin listener')}`
        await exerciseAiSettingsInBrowser(base, cookie, csrfToken)
        expect(await kernel.secrets?.get({ tenantId, owner: pluginId, name: 'api-key' })).toBe('browser-fixture-key')
        expect(chat).not.toHaveBeenCalled()
      } finally { await server.stop() }
    } finally { await kernel.stop() }
  })
}, 60_000)

async function exerciseAiSettingsInBrowser(base: string, cookie: string, csrfToken: string) {
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ locale: 'en-US', viewport: { width: 390, height: 844 } })
    await context.addCookies(cookie.split('; ').map(part => {
      const separator = part.indexOf('=')
      return { name: part.slice(0, separator), value: part.slice(separator + 1), url: base }
    }))
    const page = await context.newPage()
    page.setDefaultTimeout(7_500)
    const errors: Error[] = []
    const policyViolations: string[] = []
    page.on('pageerror', failure => errors.push(failure))
    page.on('console', message => {
      if (message.text().includes('Content Security Policy')) policyViolations.push(message.text())
    })
    await page.goto(base + '/admin/settings/ai')
    await browserExpect(page.getByRole('heading', { name: 'AI settings' })).toBeVisible()
    await browserExpect(page.getByText('31 of 8,192 tokens')).toBeVisible()
    expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)

    await page.getByRole('combobox', { name: 'AI provider' }).press('Enter')
    await page.getByRole('option', { name: 'Fixture AI' }).click()
    const secret = page.getByLabel('API key', { exact: true })
    await browserExpect(secret).toHaveValue('')
    await secret.fill('browser-fixture-key')
    const model = page.getByRole('combobox', { name: /^Model\b/u })
    await model.fill(selection.model)
    const save = page.getByRole('button', { name: 'Save changes', exact: true })
    const testConnection = page.getByRole('button', { name: 'Test connection', exact: true })
    await browserExpect(testConnection).toBeDisabled()
    await save.click()
    await browserExpect(page.getByText('AI settings saved.')).toBeVisible()
    await browserExpect(secret).toHaveValue('')
    await testConnection.click()
    await browserExpect(page.getByText(/The selected model is available/u)).toBeVisible()
    await browserExpect(page.locator('datalist option')).toHaveAttribute('value', selection.model)

    const path = base + '/api/v1/ai/settings'
    const tag = (await page.request.get(path)).headers().etag ?? expect.unreachable('Missing settings ETag')
    expect((await page.request.patch(path, {
      headers: { 'If-Match': tag, 'X-WF-CSRF': csrfToken }, data: { selection: { ...selection, model: 'newer-model' } },
    })).status()).toBe(200)
    await model.fill('browser-model')
    await save.click()
    await browserExpect(page.getByRole('alert')).toContainText('Someone changed these AI settings.')
    await page.getByRole('button', { name: 'Load latest settings' }).click()
    await browserExpect(model).toHaveValue('browser-model')
    await save.click()
    await browserExpect(page.getByText('AI settings saved.')).toBeVisible()
    expect((await (await page.request.get(path)).json()).selection).toEqual({ provider, model: 'browser-model' })
    expect(errors).toEqual([])
    expect(policyViolations).toEqual([])
  } finally { await browser.close() }
}
