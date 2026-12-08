import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createRespondentLocaleRoute, createRespondentReadRoute, createRespondentStartRoute } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('starts an anonymous respondent with scoped hooks, rate limits and pinned bundles', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 117))
    const owner = { id: 'fixture-runtime', trust: 'core' } as const
    const kernel = await createWrongformKernel({
      directory: process.cwd(), database, plugins: [], enabledPluginIds: () => new Set([owner.id]),
      hookLogger: { warn() {}, error() {} },
    })
    try {
      const suite = new Set<string>()
      kernel.hooks.on(owner, 'session.beforeStart', ({ request }, ctx) => {
        expect(ctx.tenantId).toBe(tenantId)
        if (request.userAgent === 'blocked-agent') ctx.veto('auth.forbidden', 'Start blocked by policy')
        suite.add('start')
      })
      kernel.hooks.on(owner, 'runtime.bootstrap', ({ payload }, ctx) => {
        if (payload.session && typeof payload.session === 'object' && 'locale' in payload.session && payload.session.locale === 'tr') {
          ctx.veto('auth.forbidden', 'Bootstrap blocked by policy')
        }
        suite.add('bootstrap')
        return { payload: { ...payload, form: { id: 'spoofed' }, session: { id: 'spoofed' }, messages: { welcome: 'Welcome' },
          initialValues: { injected: true } } }
      })
      const integrity = 'sha256-' + Buffer.alloc(32, 67).toString('base64')
      const runtime = { ...kernel, listClientBundles: async () => [
        { pluginId: 'core-fields', version: '0.33.0', entry: 'runtime' as const, integrity },
        { pluginId: 'core-fields', version: '0.33.0', entry: 'builder' as const, integrity },
        { pluginId: 'core-display', version: '0.9.9', entry: 'runtime' as const, integrity },
      ] }
      const rateChecks: { namespace: string; subject: string; limit: number; windowMs: number }[] = []
      const limiter = createRateLimiter(database, { secret: Buffer.alloc(32, 118) })
      let narrowLinkLimit = false
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate() { throw new Error('Public forms must not use a management session') } },
        rateLimiter: { async consume(rule) {
          rateChecks.push(rule)
          return limiter.consume(narrowLinkLimit && rule.namespace === 'respondent-start-link' ? { ...rule, limit: 1 } : rule)
        } },
        routes: [createRespondentStartRoute({ database, kernel: runtime })],
      })
      const id = 'lnk_public_' + formId
      const location = { tenantSlug: 'realtime-test', slug: 'realtime-form' }
      const request = (link = location, locale = 'en', userAgent = 'test-agent') => app.fetch(new Request('https://forms.example.test/api/public/v1/sessions', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'user-agent': userAgent },
        body: JSON.stringify({ link, locale, prefill: { injected: 'ignored' } }),
      }), '127.0.0.1')
      const sessions = () => pool.query('SELECT id, form_version_id FROM core.respondent_sessions WHERE tenant_id = $1 AND form_id = $2', [tenantId, formId])
      expect((await request({ ...location, slug: 'missing' })).status).toBe(404)
      expect((await request()).status).toBe(410)
      expect(await sessions()).toEqual([])

      const versionId = newId('fv')
      const schema = emptySchema('en')
      await pool.query("UPDATE core.tenants SET settings = $2::jsonb WHERE id = $1", [tenantId, { timezone: 'Europe/Istanbul' }])
      await pool.query(`
        INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
        VALUES ($1,$2,$3,1,$4::jsonb,'fixture',$5::jsonb,0,'test')
      `, [versionId, tenantId, formId, { ...schema, settings: { ...schema.settings, locales: ['en', 'tr'] } },
        { 'core-fields': '0.33.0', 'core-display': '0.3.0' }])
      await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
      expect((await request(location, 'en', 'blocked-agent')).status).toBe(403)
      expect((await request(location, 'tr')).status).toBe(403)
      expect(await sessions()).toEqual([])

      rateChecks.length = 0
      const started = await request()
      expect(started.status).toBe(201)
      expect(started.headers.get('cache-control')).toBe('no-store')
      const raw: unknown = await started.json()
      const issued = v.object({ sessionToken: v.string(), bootstrap: v.object({ session: v.object({ id: v.string() }) }) }).parse(raw)
      expect(raw).toMatchObject({
        sessionToken: expect.stringMatching(/^rs_[0-9A-HJKMNP-TV-Z]{26}\.[A-Za-z0-9_-]{43}$/u),
        bootstrap: { session: { locale: 'en', timezone: 'Europe/Istanbul' }, form: { id: formId, versionId, version: 1 },
          registry: { plugins: [{ id: 'core-fields', version: '0.33.0', runtimeUrl: '/_plugins/core-fields/0.33.0/runtime.js?v=' + Buffer.from(integrity.slice(7), 'base64').toString('base64url'), integrity }] },
          initialValues: {}, linkContext: { prefill: {}, url: {} }, lockedKeys: [], messages: { welcome: 'Welcome' } },
      })
      expect(issued.sessionToken.startsWith(issued.bootstrap.session.id + '.')).toBe(true)
      expect(await sessions()).toEqual([{ id: issued.bootstrap.session.id, form_version_id: versionId }])
      expect(rateChecks).toEqual([
        { namespace: 'respondent-start-ip', subject: '127.0.0.1', limit: 30, windowMs: 600_000 },
        { namespace: 'respondent-start-link', subject: id, limit: 600, windowMs: 600_000 },
      ])
      expect([...suite]).toEqual(['start', 'bootstrap'])
      narrowLinkLimit = true
      const limited = await request()
      expect(limited.status).toBe(429)
      expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
      expect(await sessions()).toHaveLength(1)
    } finally { await kernel.stop() }
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('returns only published function sources after form session validation', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 118))
    const owner = { id: 'fixture-runtime', trust: 'core' } as const
    const kernel = await createWrongformKernel({
      directory: process.cwd(), database, plugins: [], enabledPluginIds: () => new Set([owner.id]),
      hookLogger: { warn() {}, error() {} },
    })
    try {
      const observedRegistries: unknown[] = []
      kernel.hooks.on(owner, 'runtime.bootstrap', ({ payload }) => { observedRegistries.push(payload.registry) })
      const scriptId = newId('tsc')
      const sources = ['export default () => "published source"', 'export default () => "unpublished replacement"']
      const sourceHash = (source: string) => createHash('sha256').update(source).digest('hex')
      await pool.query(`
        INSERT INTO core.tenant_scripts (id, tenant_id, kind, name, created_by)
        SELECT $1, tenant_id, 'function', 'label', created_by FROM core.forms WHERE tenant_id = $2 AND id = $3
      `, [scriptId, tenantId, formId])
      for (const [index, source] of sources.entries()) {
        await pool.query(`
          INSERT INTO core.tenant_script_versions (tenant_id, script_id, version, source, source_hash, created_by)
          SELECT tenant_id, id, $3, $4, $5, created_by FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2
        `, [tenantId, scriptId, index + 1, source, sourceHash(source)])
      }
      await pool.query("UPDATE core.tenant_scripts SET status = 'active', active_version = 2 WHERE tenant_id = $1 AND id = $2", [tenantId, scriptId])

      const versionId = newId('fv')
      const schema = emptySchema('en')
      const published = sources[0] ?? expect.unreachable('Published fixture source is missing')
      const lock = (fingerprint: string) => ({ 'tenant.label': { id: scriptId, version: 1, sourceHash: fingerprint } })
      await pool.query(`
        INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, script_lock, draft_rev, published_by)
        VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}'::jsonb,$5::jsonb,0,'test')
      `, [versionId, tenantId, formId, { ...schema, settings: { ...schema.settings, locales: ['en', 'tr'] } }, lock(sourceHash(published))])
      await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])

      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests }, rateLimiter: createRateLimiter(database, { secret: Buffer.alloc(32, 120) }),
        routes: [createRespondentStartRoute({ database, kernel }), createRespondentReadRoute({ database, kernel }),
          createRespondentLocaleRoute({ database, kernel })],
      })
      const url = 'https://forms.example.test/api/public/v1/sessions'
      const start = () => app.fetch(new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ link: { tenantSlug: 'realtime-test', slug: 'realtime-form' } }) }), '127.0.0.1')
      const started = await start()
      expect(started.status, await started.clone().text()).toBe(201)
      const raw: unknown = await started.json()
      const issued = v.object({ sessionToken: v.string(), bootstrap: v.object({ session: v.object({ id: v.string() }) }) }).parse(raw)
      const registry = { tenantScripts: [{ name: 'label', source: published }] }
      expect(raw).toMatchObject({ bootstrap: { registry } })
      const sessionUrl = url + '/' + issued.bootstrap.session.id
      expect((await app.fetch(new Request(sessionUrl))).status).toBe(401)
      const headers = { Authorization: 'Bearer ' + issued.sessionToken, 'Content-Type': 'application/json' }
      const read = await app.fetch(new Request(sessionUrl, { headers }))
      expect(read.status).toBe(200)
      expect(read.headers.get('cache-control')).toBe('no-store')
      expect(await read.json()).toMatchObject({ registry })
      const locale = await app.fetch(new Request(sessionUrl + '/locale', { method: 'PATCH', headers, body: '{"locale":"tr"}' }))
      expect(locale.status).toBe(200)
      expect(await locale.json()).toMatchObject({ session: { locale: 'tr' }, registry })
      expect(observedRegistries).toEqual([{ plugins: [] }, { plugins: [] }, { plugins: [] }])

      await pool.query('UPDATE core.form_versions SET script_lock = $3::jsonb WHERE tenant_id = $1 AND id = $2',
        [tenantId, versionId, lock('1'.repeat(64))])
      const unavailable = await start()
      expect(unavailable.status).toBe(503)
      expect(await unavailable.text()).not.toContain(published)
      expect(await pool.query('SELECT id FROM core.respondent_sessions WHERE tenant_id = $1 AND form_id = $2', [tenantId, formId]))
        .toEqual([{ id: issued.bootstrap.session.id }])
    } finally { await kernel.stop() }
  })
})
