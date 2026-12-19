import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { chromium, expect as browserExpect } from '@playwright/test'
import { createIdentitySessions, createRateLimiter, createServerContext, createWrongformKernel, parsePluginManifest, runCoreMigrations, SecretKeyRing, ServiceRegistry } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import {
  createAiSettingsRoutes, createHttpApp, createPluginAssets, createSessionAuthenticator, createSessionManagementRoutes, createTenantAi, loadAdminSpa, loadBrowserAssets, startServer,
} from '@wrongform/server'
import type { HttpAppOptions } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { browserSessionCookies } from './identity-test-fixture.js'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const pluginId = 'fixture-ai'
const provider = `${pluginId}/chat`
const selection = { provider, model: 'project-model', fallbackModel: 'project-backup' }
const key = 'fixture-settings-key'
const backupId = 'fixture-ai-backup'
const backup = { provider: backupId + '/chat', model: 'backup-model' }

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
      const listModels = vi.fn<(configuration: unknown, signal?: AbortSignal) => Promise<readonly { id: string; local: boolean; tools?: boolean }[]>>()
        .mockResolvedValue([{ id: selection.model, local: false, tools: true }])
      const chat = vi.fn(async function* () { yield { type: 'done' } as const })
      kernel.registries.aiProviders.registerForReload(pluginId, { name: 'chat', configSchema: v.strictObject({ apiKey: v.string() }), listModels, chat })
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const options = {
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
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
      expect(await connected.json()).toEqual({ models: [{ id: selection.model, local: false, tools: true }], selectedModelAvailable: true })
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

      const backupLabel = { en: 'Fixture Backup' }
      await pool.query(`
        INSERT INTO core.plugin_installations (plugin_id, version, status, trust, manifest)
        VALUES ($1,'1.0.0','installed','core',$2::jsonb)
      `, [backupId, { displayName: backupLabel }])
      await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1, $2, true)', [tenantId, backupId])
      kernel.configurations.register(parsePluginManifest({
        id: backupId, version: '1.0.0', engine: '*', trust: 'core', author: 'WrongForm', license: 'MIT',
        displayName: backupLabel, description: backupLabel, entries: {}, integrity: {}, configScope: 'tenant', config: { type: 'object' },
      }), v.strictObject({}))
      const backupChat = vi.fn(async function* () { yield { type: 'done' } as const })
      kernel.registries.aiProviders.registerForReload(backupId, {
        name: 'chat', configSchema: v.strictObject({}), async listModels() { return [{ id: backup.model, local: true }] },
        chat: backupChat,
      })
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
        const glossary = [{ source: 'Glossary test marker', target: 'Test terimi', locale: 'tr' }]
        const beforeGlossary = await fetchSettings()
        expect(await beforeGlossary.json()).toMatchObject({ glossary })
        await setPermissions(['tenant:read'])
        expect((await update(header(beforeGlossary), { selection: null, glossary: [] })).status).toBe(403)
        await setPermissions(['tenant:read', 'tenant:manage', 'plugins:manage'])
        expect((await update(header(beforeGlossary), { selection, glossary: [...glossary, ...glossary] })).status).toBe(422)
        const disabledWithTerms = await update(header(beforeGlossary), { selection: null })
        expect(disabledWithTerms.status).toBe(200)
        expect(await disabledWithTerms.json()).toMatchObject({ selection: null, glossary })
        expect((await update(header(beforeGlossary), { selection: null, glossary: [] })).status).toBe(409)
        const resumedWithTerms = await update(header(disabledWithTerms), { selection })
        expect(await resumedWithTerms.json()).toMatchObject({ selection, glossary })
        const recorded = await pool.query('SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = $2', [tenantId, 'tenant.ai_settings_updated'])
        expect(JSON.stringify(recorded)).not.toContain('Glossary test marker')
        expect(chat).not.toHaveBeenCalled()
        expect(backupChat).not.toHaveBeenCalled()
      } finally { await server.stop() }
    } finally { await kernel.stop() }
  })
}, 60_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('routes a saved feature to its own provider and keeps legacy settings edits compatible', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 113)
    const { database, tenantId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    await pool.query("UPDATE core.roles SET permissions = ARRAY['tenant:read','tenant:manage'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    await pool.query("UPDATE core.plans SET limits = '{\"aiTokensPerMonth\":8192}' WHERE id = 'realtime-test'")
    const alternate = 'rules-fixture'
    const target = { provider: alternate + '/chat', model: 'rule-specialist' }
    const assignments = { 'builder.rule': target }
    const hookLogger = { warn() {}, error() {} }
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger })
    try {
      async function register(id: string, model: string) {
        const name = { en: id }
        await pool.query(`
          INSERT INTO core.plugin_installations (plugin_id, version, status, trust, manifest)
          VALUES ($1,'1.0.0','installed','core',$2::jsonb)
        `, [id, { displayName: name }])
        const configSchema = v.strictObject({ profile: v.string() })
        kernel.configurations.register(parsePluginManifest({
          id, version: '1.0.0', engine: '*', trust: 'core', author: 'WrongForm', license: 'MIT',
          displayName: name, description: { en: 'Feature routing fixture' }, entries: {}, integrity: {}, configScope: 'tenant', config: { type: 'object' },
        }), configSchema)
        const listModels = vi.fn<(configuration: { profile: string }) => Promise<{ id: string; local: boolean; vision?: boolean }[]>>()
          .mockResolvedValue([{ id: model, local: true }])
        const chat = vi.fn(async function* (): AsyncIterable<AiChunk> {
          yield { type: 'text', delta: model } as const
          yield { type: 'done' } as const
        })
        kernel.registries.aiProviders.registerForReload(id, { name: 'chat', configSchema, listModels, chat })
        return { listModels, chat }
      }
      const primary = await register(pluginId, selection.model)
      const specific = await register(alternate, target.model)
      const enable = (id: string) => pool.query(`
        INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled, config) VALUES ($1,$2,true,$3::jsonb)
        ON CONFLICT (tenant_id, plugin_id) DO UPDATE SET enabled = true
      `, [tenantId, id, { profile: id }])
      await enable(pluginId)

      const sessions = createIdentitySessions(database, { masterKey })
      const resolvePermissions = kernel.authorization?.resolvePermissions ?? expect.unreachable('Expected authorization')
      const options = {
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: createAiSettingsRoutes(kernel),
      } satisfies HttpAppOptions
      const createReplica = () => createHttpApp({ ...options, rateLimiter: createRateLimiter(database, { secret: masterKey }) })
      const app = createReplica()
      const path = 'http://127.0.0.1/api/v1/ai/'
      const fetchSelection = () => app.fetch(new Request(path + 'settings', { headers: { cookie } }))
      const update = (etag: string, next: object | null, settings: object = {}) => app.fetch(new Request(path + 'settings', { method: 'PATCH',
        headers: { cookie, 'If-Match': etag, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ selection: next, ...settings }),
      }))
      const etagOf = (response: Response) => response.headers.get('etag') ?? expect.unreachable('Expected settings revision')
      const connection = (suffix = '', replica = app) => replica.fetch(new Request(path + 'connection' + suffix, {
        method: 'POST', headers: { cookie, 'X-WF-CSRF': csrfToken },
      }))
      const initial = etagOf(await fetchSelection())
      expect((await update(initial, { ...selection, perFeature: assignments })).status).toBe(409)
      expect((await update(initial, { ...selection, fallback: target })).status).toBe(409)
      await enable(alternate)
      const saved = await update(initial, { ...selection, perFeature: assignments })
      expect(saved.status).toBe(200)
      expect(await saved.json()).toMatchObject({ selection: { ...selection, perFeature: assignments } })
      const previousClient = await update(etagOf(saved), { ...selection, model: 'revised-default' })
      expect(previousClient.status).toBe(200)
      expect(await previousClient.json()).toMatchObject({ selection: { ...selection, model: 'revised-default', perFeature: assignments } })
      expect(await (await connection('?feature=builder.rule')).json()).toEqual({
        models: [{ id: target.model, local: true }], selectedModelAvailable: true,
      })
      expect(specific.listModels).toHaveBeenCalledOnce()
      expect(primary.listModels).not.toHaveBeenCalled()
      expect((await connection('?feature=unknown')).status).toBe(422)

      const createGateway = () => createTenantAi({ database, kernel, rateLimiter: createRateLimiter(database, { secret: masterKey }) })
      const ai = createGateway()
      async function reply(feature: 'builder.chat' | 'builder.rule' | 'submission.extract', requestId = 'fixture-' + feature,
        image = false, gateway = ai) {
        const output = []
        for await (const chunk of gateway.chat({ tenantId, requestId }, {
          feature, stream: false, messages: [{ role: 'user', content: image
            ? [{ type: 'image', mime: 'image/png', data: new Uint8Array([0]) }]
            : 'Synthetic task' }],
        })) output.push(chunk)
        return output
      }
      expect(await reply('builder.rule')).toEqual([{ type: 'text', delta: target.model }, { type: 'done' }])
      expect(specific.chat).toHaveBeenCalledExactlyOnceWith({ profile: alternate }, expect.objectContaining({ feature: 'builder.rule', model: target.model }))
      await reply('builder.chat')
      expect(primary.chat).toHaveBeenCalledExactlyOnceWith({ profile: pluginId }, expect.objectContaining({ feature: 'builder.chat', model: 'revised-default' }))

      await pool.query('UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = $2', [tenantId, alternate])
      await expect(reply('builder.rule')).rejects.toMatchObject({ code: 'ai.provider_unavailable' })
      expect(specific.chat).toHaveBeenCalledOnce()
      const cleared = await update(etagOf(previousClient), { ...selection, perFeature: {} })
      expect(cleared.status).toBe(200)
      await reply('builder.rule')
      expect(primary.chat).toHaveBeenLastCalledWith({ profile: pluginId }, expect.objectContaining({ feature: 'builder.rule', model: selection.model }))

      await enable(alternate)
      const explicitFallback = await update(etagOf(cleared), { ...selection, fallback: target })
      expect(explicitFallback.status).toBe(200)
      const legacyEdit = await update(etagOf(explicitFallback), selection)
      expect(legacyEdit.status).toBe(200)
      expect(await legacyEdit.json()).toMatchObject({ selection: { provider, model: selection.model, perFeature: {}, fallback: target } })
      expect(await (await connection('?target=fallback')).json()).toEqual({
        models: [{ id: target.model, local: true }], selectedModelAvailable: true,
      })
      expect(specific.listModels).toHaveBeenLastCalledWith({ profile: alternate }, expect.any(AbortSignal))
      expect((await connection('?target=fallback&feature=builder.rule')).status).toBe(422)

      async function* transient() {
        yield { type: 'usage', inputTokens: 3, outputTokens: 0 } as const
        throw Object.assign(new Error('Synthetic transport failure'), { code: 'ai.provider_http_error', status: 503 })
      }
      primary.chat.mockImplementationOnce(transient)
      expect(await reply('builder.chat', 'fixture-fallback')).toEqual([{ type: 'text', delta: target.model }, { type: 'done' }])
      expect(specific.chat).toHaveBeenLastCalledWith({ profile: alternate }, expect.objectContaining({ model: target.model }))
      expect(await pool.query('SELECT provider, status FROM core.ai_usage WHERE tenant_id = $1 AND request_id = $2 ORDER BY provider',
        [tenantId, 'fixture-fallback'])).toEqual([
        { provider, status: 'failed' }, { provider: target.provider, status: 'completed' },
      ])

      primary.listModels.mockResolvedValueOnce([{ id: selection.model, local: true, vision: true }])
      primary.chat.mockImplementationOnce(transient)
      await expect(reply('builder.chat', 'fixture-fallback-image', true)).rejects.toMatchObject({ code: 'validation.ai_model_capability' })
      expect(specific.chat).toHaveBeenCalledTimes(2)
      expect(specific.listModels).toHaveBeenCalledTimes(3)

      await pool.query('UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = $2', [tenantId, alternate])
      primary.chat.mockImplementationOnce(transient)
      await expect(reply('builder.chat')).rejects.toMatchObject({ code: 'ai.provider_failed' })
      expect(specific.chat).toHaveBeenCalledTimes(2)
      expect((await connection('?target=fallback')).status).toBe(409)
      const sameTarget = await update(etagOf(legacyEdit), { provider, model: selection.model, fallback: { provider, model: selection.model } })
      expect(sameTarget.status).toBe(200)
      primary.chat.mockClear().mockImplementationOnce(transient)
      await expect(reply('builder.chat')).rejects.toMatchObject({ code: 'ai.provider_failed' })
      expect(primary.chat).toHaveBeenCalledOnce()

      const withoutFallback = await update(etagOf(sameTarget), { provider, model: selection.model, fallback: null })
      expect(withoutFallback.status).toBe(200)
      const { selection: clearedSelection } = v.object({ selection: v.record(v.string(), v.unknown()) }).parse(await withoutFallback.json())
      expect(clearedSelection).toEqual({ provider, model: selection.model, perFeature: {} })

      const privacy = { requireLocalForSubmissionData: true }
      const policy = await update(etagOf(withoutFallback), { provider, model: selection.model }, { privacy })
      expect(policy.status).toBe(200)
      expect(await policy.json()).toMatchObject({ privacy })
      const previousUpdate = await update(etagOf(policy), { provider, model: 'older-client-model' })
      expect(previousUpdate.status).toBe(200)
      expect(await previousUpdate.json()).toMatchObject({ privacy })
      primary.listModels.mockResolvedValueOnce([{ id: 'older-client-model', local: false }])
      primary.chat.mockClear()
      await expect(reply('submission.extract')).rejects.toMatchObject({ code: 'validation.ai_model_local_required' })
      expect(primary.chat).not.toHaveBeenCalled()
      await reply('builder.chat')
      expect(primary.chat).toHaveBeenCalledOnce()

      await enable(alternate)
      const local = await update(etagOf(previousUpdate), target)
      expect(local.status).toBe(200)
      await expect(reply('submission.extract')).resolves.toEqual([{ type: 'text', delta: target.model }, { type: 'done' }])
      const disabled = await update(etagOf(local), null)
      expect(disabled.status).toBe(200)
      expect(await disabled.json()).toMatchObject({ selection: null, privacy })

      const mask = await update(etagOf(disabled), null, { privacy: { ...privacy, piiPolicy: 'mask' } })
      expect(mask.status).toBe(200)
      expect(await mask.json()).toMatchObject({ privacy: { ...privacy, piiPolicy: 'mask' } })
      const older = await update(etagOf(mask), null, { privacy: { requireLocalForSubmissionData: false } })
      expect(older.status).toBe(200)
      expect(await older.json()).toMatchObject({ privacy: { requireLocalForSubmissionData: false, piiPolicy: 'mask' } })

      expect((await update(etagOf(older), { ...selection, perFeature: assignments, fallback: target })).status).toBe(200)
      const usageQuery = 'SELECT id FROM core.ai_usage WHERE tenant_id = $1 ORDER BY id'
      const previousUsage = await pool.query(usageQuery, [tenantId])
      primary.listModels.mockClear()
      specific.listModels.mockClear()
      const replica = createReplica()
      const checks = await Promise.all(['', '?feature=builder.rule', '?target=fallback'].flatMap(suffix =>
        Array.from({ length: 4 }, (_, index) => connection(suffix, index % 2 === 0 ? replica : app))))
      // The earlier feature and fallback checks already occupied two slots.
      expect(checks.map(check => check.status).sort()).toEqual([...Array(10).fill(200), 429, 429])
      for (const check of checks.filter(result => result.status === 429)) {
        expect(Number(check.headers.get('Retry-After'))).toBeGreaterThan(0)
        expect(await check.json()).toMatchObject({ code: 'rate_limited' })
      }
      expect(primary.listModels.mock.calls.length + specific.listModels.mock.calls.length).toBe(10)
      expect(await pool.query(usageQuery, [tenantId])).toEqual(previousUsage)

      const limiter = createRateLimiter(database, { secret: masterKey })
      const rule = { namespace: 'ai-generation-catalog', subject: tenantId, limit: 60, windowMs: 60_000 } as const
      let admitted = await limiter.consume(rule)
      for (let count = 1; count < rule.limit && admitted.remaining > 1; count++) {
        admitted = await limiter.consume(rule)
      }
      expect(admitted).toMatchObject({ allowed: true, remaining: 1 })
      const workerGateway = createGateway()
      primary.listModels.mockClear()
      primary.chat.mockClear()
      const catalogChecks = await Promise.allSettled([
        reply('builder.chat', 'catalog-api', true),
        reply('builder.chat', 'catalog-worker', true, workerGateway),
      ])
      expect(catalogChecks).toEqual(expect.arrayContaining([
        expect.objectContaining({ status: 'rejected', reason: expect.objectContaining({ code: 'rate_limited' }) }),
        expect.objectContaining({ status: 'rejected', reason: expect.objectContaining({ code: 'validation.ai_model_capability' }) }),
      ]))
      expect(primary.listModels).toHaveBeenCalledOnce()
      expect(primary.chat).not.toHaveBeenCalled()
      expect(await pool.query(usageQuery, [tenantId])).toEqual(previousUsage)
      await pool.query("UPDATE core.plans SET limits = '{\"aiTokensPerMonth\":50000}' WHERE id = 'realtime-test'")
      await expect(reply('builder.chat', 'catalog-independent-text')).resolves.toContainEqual({ type: 'done' })
    } finally { await kernel.stop() }
  })
}, 35_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('protects response data with the packaged guard before either provider', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId } = await seedRealtimeForm(pool, masterKey)
    await pool.query(`UPDATE core.plans SET limits = '{"aiTokensPerMonth":50000}' WHERE id = 'realtime-test'`)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const guard = 'ai-pii-guard'
      const directory = new URL('../../../plugins/ai-pii-guard/dist/', import.meta.url)
      const manifest = parsePluginManifest(JSON.parse(await readFile(new URL('plugin.json', directory), 'utf8')))
      const bundle: unknown = await import(/* @vite-ignore */ new URL('server.js', directory).href)
      const setup = v.object({ default: v.custom<(context: object) => void | Promise<void>>(value => typeof value === 'function') }).parse(bundle).default
      const actual = createServerContext(manifest, kernel.registries, new ServiceRegistry(), {
        hooks: kernel.hooks, approvedPermissions: new Set(manifest.permissions),
      })
      await setup(actual.context)
      actual.seal()

      async function enable(id: string) {
        await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, status, trust, manifest)
          VALUES ($1,'0.1.0','installed','core',$2::jsonb)`, [id, { displayName: { en: id } }])
        await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,$2,true)', [tenantId, id])
      }
      await enable(guard)
      async function installProvider(id: string, model: string) {
        await enable(id)
        const configSchema = v.strictObject({})
        const name = { en: id }
        kernel.configurations.register(parsePluginManifest({
          id, version: '0.1.0', engine: '*', trust: 'core', author: 'WrongForm', license: 'MIT',
          displayName: name, description: name, entries: {}, integrity: {}, configScope: 'tenant', config: { type: 'object' },
        }), configSchema)
        const listModels = vi.fn(async () => [{ id: model, local: false, vision: true }])
        const chat = vi.fn<(_config: object, input: AiChatRequest) => AsyncIterable<AiChunk>>(async function* () {
          yield { type: 'text', delta: '{"email":"⟦P' }
          yield { type: 'text', delta: 'II_1⟧","reference":"⟦PII_2⟧","foreign":"⟦PII_99⟧"}' }
          yield { type: 'toolCall', id: 'tool-1', name: 'lookup', inputDelta: '{"query":"⟦PII_' }
          yield { type: 'toolCall', id: 'tool-1', inputDelta: '1⟧"}' }
          yield { type: 'done' }
        })
        kernel.registries.aiProviders.registerForReload(id, { name: 'chat', configSchema, listModels, chat })
        return { listModels, chat }
      }
      const first = await installProvider(pluginId, selection.model)
      const fallback = await installProvider(backupId, backup.model)
      const setPolicy = (piiPolicy: 'off' | 'mask' | 'block') => pool.query(
        'UPDATE core.tenants SET settings = $2::jsonb WHERE id = $1', [tenantId, {
          ai: { provider, model: selection.model, fallback: backup }, aiPrivacy: { piiPolicy, requireLocalForSubmissionData: false },
        }],
      )
      const email = 'fixture.contact@example.test'
      const reference = 619573
      const location = 'Room "North"\\Archive\nLevel [2]'
      const input: AiChatRequest = {
        feature: 'submission.summarize', stream: true,
        messages: [{ role: 'user', content: 'Summarize the entry for ' + email },
          { role: 'user', content: JSON.stringify({ documentText: 'Location: ' + location }) }],
        tools: [{ name: 'lookup', description: 'Find ' + email, inputSchema: { type: 'object' } }],
        responseFormat: { type: 'json_schema', schema: { type: 'object', title: 'Result for ' + email } },
        responseData: { values: { email, reference, location, status: 'new' }, sensitive: [['email'], ['reference'], ['location']] },
      }
      const ai = createTenantAi({ database, kernel, rateLimiter: createRateLimiter(database, { secret: masterKey }) })
      async function reply(requestId: string, request = input, requireResponsePrivacy = false) {
        const output: AiChunk[] = []
        for await (const chunk of ai.chat({ tenantId, requestId, requireResponsePrivacy }, request)) output.push(chunk)
        return output
      }
      await setPolicy('mask')
      first.chat.mockImplementationOnce(async function* () {
        yield { type: 'usage', inputTokens: 3, outputTokens: 0 }
        throw Object.assign(new Error('Synthetic transport failure'), { code: 'ai.provider_http_error', status: 503 })
      })
      expect(await reply('mask-fallback')).toEqual([
        { type: 'text', delta: JSON.stringify({ email, reference, foreign: '⟦PII_99⟧' }) },
        { type: 'toolCall', id: 'tool-1', name: 'lookup', inputDelta: JSON.stringify({ query: email }) },
        { type: 'done' },
      ])
      for (const route of [first.chat, fallback.chat]) {
        expect(route).toHaveBeenCalledOnce()
        const sent = route.mock.calls[0]?.[1]
        expect(sent).not.toHaveProperty('responseData')
        expect(sent).not.toHaveProperty('restoreResponse')
        const serialized = JSON.stringify(sent)
        expect(serialized).toContain('⟦PII_1⟧')
        expect(serialized).toContain('⟦PII_2⟧')
        expect(serialized).not.toContain(email)
        expect(serialized).not.toContain(String(reference))
        expect(serialized).not.toContain('Archive')
        const document = sent?.messages[1]?.content
        expect(typeof document === 'string' ? JSON.parse(document) : document)
          .toEqual({ documentText: expect.stringMatching(/^Location: ⟦PII_\d+⟧$/u) })
      }
      const unscoped: AiChatRequest = { feature: input.feature, stream: false, messages: input.messages }
      await expect(reply('unscoped', unscoped)).rejects.toMatchObject({ code: 'validation.ai_privacy_scope' })
      const withImage: AiChatRequest = { ...input, messages: [{ role: 'user', content: [
        { type: 'image', mime: 'image/png', data: new Uint8Array([0]) },
      ] }] }
      await expect(reply('remote-image', withImage)).rejects.toMatchObject({ code: 'validation.ai_model_local_required' })
      await setPolicy('block')
      await expect(reply('block')).rejects.toMatchObject({ code: 'validation.ai_pii_blocked' })
      await expect(reply('block-image', { ...withImage, responseData: { values: {}, sensitive: [] } }))
        .rejects.toMatchObject({ code: 'validation.ai_pii_blocked' })
      await pool.query('UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = $2', [tenantId, guard])
      await expect(reply('missing-guard')).rejects.toMatchObject({ code: 'validation.ai_privacy_unavailable' })
      expect(first.chat).toHaveBeenCalledOnce()
      expect(fallback.chat).toHaveBeenCalledOnce()
      expect(await pool.query('SELECT request_id FROM core.ai_usage WHERE tenant_id = $1 AND request_id <> $2', [tenantId, 'mask-fallback'])).toEqual([])

      await pool.query('UPDATE core.tenant_plugins SET enabled = true WHERE tenant_id = $1 AND plugin_id = $2', [tenantId, guard])
      expect((await reply('allow-nonsensitive', { ...unscoped, responseData: { values: { status: 'new' }, sensitive: [] } })).at(-1))
        .toEqual({ type: 'done' })
      await setPolicy('mask')
      first.listModels.mockResolvedValueOnce([{ id: selection.model, local: true, vision: true }])
      expect((await reply('local-image', withImage)).at(-1)).toEqual({ type: 'done' })
      expect(first.chat.mock.lastCall?.[1].messages[0]?.content).toEqual(withImage.messages[0]?.content)
      await setPolicy('off')
      expect((await reply('analysis-off', input, true)).at(-1)).toEqual({ type: 'done' })
      expect(JSON.stringify(first.chat.mock.lastCall?.[1])).toContain('⟦PII_1⟧')
      expect(JSON.stringify(first.chat.mock.lastCall?.[1])).not.toContain(email)
      await expect(reply('analysis-off-remote-image', withImage, true)).rejects
        .toMatchObject({ code: 'validation.ai_model_local_required' })
      await pool.query(`UPDATE core.tenants SET settings = settings - 'aiPrivacy' WHERE id = $1`, [tenantId])
      expect((await reply('analysis-default', input, true)).at(-1)).toEqual({ type: 'done' })
      expect(JSON.stringify(first.chat.mock.lastCall?.[1])).not.toContain(email)
      await setPolicy('block')
      await expect(reply('analysis-block', input, true)).rejects.toMatchObject({ code: 'validation.ai_pii_blocked' })
      expect(first.chat).toHaveBeenCalledTimes(5)
      kernel.hooks.unregisterPlugin(guard)
      await expect(reply('guard-bundle-unavailable')).rejects.toMatchObject({ code: 'validation.ai_privacy_unavailable' })
      await expect(reply('analysis-no-guard', input, true)).rejects.toMatchObject({ code: 'validation.ai_privacy_unavailable' })
      expect(first.chat).toHaveBeenCalledTimes(5)

      await setPolicy('off')
      expect((await reply('allow')).at(-1)).toEqual({ type: 'done' })
      expect(JSON.stringify(first.chat.mock.lastCall?.[1])).toContain(email)
      expect(first.chat.mock.lastCall?.[1]).not.toHaveProperty('responseData')
    } finally { await kernel.stop() }
  })
}, 35_000)

async function exerciseAiSettingsInBrowser(base: string, cookie: string, csrfToken: string) {
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ locale: 'en-US', viewport: { width: 390, height: 844 } })
    await context.addCookies(browserSessionCookies(base, cookie))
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
    const save = page.getByRole('button', { name: 'Save changes', exact: true })
    const localOnly = page.getByRole('switch', { name: 'Use local models for response data' })
    await localOnly.press('Space')
    const piiPolicy = page.getByRole('combobox', { name: 'Sensitive response data' })
    await piiPolicy.press('Enter')
    await page.getByRole('option', { name: 'Mask sensitive values' }).click()
    await save.click()
    await browserExpect(page.getByText('AI settings saved.')).toBeVisible()
    await page.reload()
    await browserExpect(localOnly).toBeChecked()
    await browserExpect(piiPolicy).toHaveText('Mask sensitive values')
    expect(await (await page.request.get(base + '/api/v1/ai/settings')).json()).toMatchObject({
      selection: null, privacy: { requireLocalForSubmissionData: true, piiPolicy: 'mask' },
    })

    await page.getByRole('combobox', { name: 'AI provider' }).press('Enter')
    await page.getByRole('option', { name: 'Fixture AI' }).click()
    const secret = page.getByLabel('API key', { exact: true })
    await browserExpect(secret).toHaveValue('')
    await secret.fill('browser-fixture-key')
    const model = page.getByRole('combobox', { name: /^Primary model\b/u })
    await model.fill(selection.model)
    const testConnection = page.getByRole('button', { name: 'Test connection', exact: true })
    await browserExpect(testConnection).toBeDisabled()
    await save.click()
    await browserExpect(page.getByText('AI settings saved.')).toBeVisible()
    await browserExpect(secret).toHaveValue('')
    await testConnection.click()
    await browserExpect(page.getByText(/The selected model is available/u)).toBeVisible()
    const models = await model.getAttribute('list') ?? expect.unreachable('Expected a model list')
    await browserExpect(page.locator(`datalist[id="${models}"] option`)).toHaveAttribute('value', selection.model)

    const path = base + '/api/v1/ai/settings'
    await page.getByRole('combobox', { name: 'Assign a feature' }).press('Enter')
    await page.getByRole('option', { name: 'Rule generation' }).click()
    const assignment = page.getByRole('group', { name: 'Rule generation' })
    await assignment.getByRole('combobox', { name: /^Model\b/u }).fill(selection.model)
    const testFeature = assignment.getByRole('button', { name: 'Test connection' })
    await browserExpect(testFeature).toBeDisabled()
    await save.click()
    await browserExpect(testFeature).toBeEnabled()
    const featureRequest = page.waitForRequest(request => request.url() === base + '/api/v1/ai/connection?feature=builder.rule')
    await testFeature.click()
    expect((await featureRequest).method()).toBe('POST')
    await browserExpect(assignment.getByRole('status')).toContainText('Tool calls')
    expect((await (await page.request.get(path)).json()).selection.perFeature).toEqual({
      'builder.rule': { provider, model: selection.model },
    })
    expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
    await assignment.getByRole('button', { name: 'Use default model' }).click()
    await save.click()
    await browserExpect(page.getByText('AI settings saved.')).toBeVisible()
    await browserExpect(assignment).toHaveCount(0)
    expect((await (await page.request.get(path)).json()).selection.perFeature).toEqual({})

    const backupGroup = page.getByRole('group', { name: 'Fallback model', exact: true })
    await backupGroup.getByRole('combobox', { name: 'Fallback provider' }).press('Enter')
    await page.getByRole('option', { name: 'Fixture Backup' }).click()
    await backupGroup.getByRole('combobox', { name: /^Model\b/u }).fill(backup.model)
    const testBackup = backupGroup.getByRole('button', { name: 'Test connection' })
    await browserExpect(testBackup).toBeDisabled()
    await save.click()
    await browserExpect(testBackup).toBeEnabled()
    const backupRequest = page.waitForRequest(request => request.url() === base + '/api/v1/ai/connection?target=fallback')
    await testBackup.click()
    expect((await backupRequest).method()).toBe('POST')
    await browserExpect(backupGroup.getByRole('status')).toContainText('Local')
    expect((await (await page.request.get(path)).json()).selection.fallback).toEqual(backup)
    expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
    await backupGroup.getByRole('button', { name: 'Remove fallback' }).click()
    await save.click()
    await browserExpect(page.getByText('AI settings saved.')).toBeVisible()
    expect((await (await page.request.get(path)).json()).selection.fallback).toBeUndefined()

    const tag = (await page.request.get(path)).headers().etag ?? expect.unreachable('Missing settings ETag')
    expect((await page.request.patch(path, {
      headers: { 'If-Match': tag, 'X-WF-CSRF': csrfToken }, data: { selection: { ...selection, model: 'newer-model' } },
    })).status()).toBe(200)
    await model.fill('browser-model')
    await save.click()
    await browserExpect(page.getByRole('alert')).toContainText('Someone changed these AI settings.')
    await page.getByRole('button', { name: 'Load latest settings' }).click()
    await browserExpect(model).toHaveValue('browser-model')
    await browserExpect(backupGroup.getByRole('combobox', { name: /^Model\b/u })).toHaveValue(selection.fallbackModel)
    await save.click()
    await browserExpect(page.getByText('AI settings saved.')).toBeVisible()
    expect((await (await page.request.get(path)).json()).selection).toEqual({
      provider, model: 'browser-model', fallbackModel: selection.fallbackModel, perFeature: {},
    })
    await page.getByRole('button', { name: 'Add term', exact: true }).click()
    await page.getByRole('textbox', { name: 'Source term', exact: true }).fill('Glossary test marker')
    await page.getByRole('textbox', { name: 'Preferred translation', exact: true }).fill('Test terimi')
    await page.getByRole('combobox', { name: 'Target language', exact: true }).fill('tr')
    await save.click()
    await browserExpect(page.getByText('AI settings saved.')).toBeVisible()
    expect((await (await page.request.get(path)).json()).glossary).toEqual([
      { source: 'Glossary test marker', target: 'Test terimi', locale: 'tr' },
    ])
    await page.reload()
    await browserExpect(page.getByRole('textbox', { name: 'Preferred translation', exact: true })).toHaveValue('Test terimi')
    expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
    expect(errors).toEqual([])
    expect(policyViolations).toEqual([])
  } finally { await browser.close() }
}
