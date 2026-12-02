import { v } from '@oxog/vld'
import { createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createRespondentStartRoute } from '@wrongform/server'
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
