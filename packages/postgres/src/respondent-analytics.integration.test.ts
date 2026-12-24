import { fileURLToPath } from 'node:url'
import { createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations, selectPublishedAnalyticsEvents } from '@wrongform/kernel'
import { createHttpApp, createRespondentAnalyticsRoute, createRespondentSubmitRoute, identifyAccessLink, startRespondentSession } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const analytics = { id: 'analytics', package: '@wrongform/plugin-analytics', version: '0.1.0', trust: 'core' } as const
const fields = { id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.35.0', trust: 'core' } as const
const directory = fileURLToPath(new URL('../../../deploy', import.meta.url))

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('stores authorized analytics metadata for the pinned publication', { timeout: 45_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 127)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, masterKey)
    const plugins = [analytics, fields]
    const kernel = await createWrongformKernel({
      directory, database, installationPool: pool, plugins,
      corePackages: new Map(plugins.map(({ id, package: name }) => [id, name])),
      hookLogger: { warn() {}, error() {} },
    })
    try {
      expect(kernel.plugins.status(analytics.id)?.state).toBe('ready')
      expect(kernel.plugins.status(fields.id)?.state).toBe('ready')
      await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,$2,true)', [tenantId, fields.id])
      const [versionId, disabledVersion] = [newId('fv'), newId('fv')]
      const base = emptySchema('en')
      const pageId = base.pages[0]?.id ?? expect.unreachable('Missing page')
      const [visible, sensitive, excluded] = [newId('nd'), newId('nd'), newId('nd')]
      const field = (id: string, key: string) => ({
        id, key, kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 },
      })
      const schema = {
        ...base,
        pages: base.pages.map(page => ({ ...page, children: [visible, sensitive, excluded] })),
        settings: { ...base.settings, analytics: { enabled: true } },
        nodes: {
          [visible]: field(visible, 'visible'),
          [sensitive]: { ...field(sensitive, 'sensitive'), sensitive: true },
          [excluded]: { ...field(excluded, 'excluded'), analytics: { exclude: true } },
        },
      }
      await pool.query(`
        INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
        VALUES ($1,$3,$4,1,$5::jsonb,'fixture',$7::jsonb,0,'test'), ($2,$3,$4,2,$6::jsonb,'fixture','{}',0,'test')
      `, [versionId, disabledVersion, tenantId, formId, schema, base, { [fields.id]: fields.version }])
      const publish = (id: string) => pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2",
        [tenantId, formId, id])
      await publish(versionId)
      const location = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'realtime-form' })
        ?? expect.unreachable('Missing form link')
      async function start(id: string) {
        const result = await startRespondentSession({ database, location, expectedVersionId: id, now: new Date(), requestedLocale: null, acceptLanguage: null })
        return result.kind === 'started' ? result : expect.unreachable('Missing respondent session')
      }
      const enabled = await start(versionId)
      await publish(disabledVersion)
      const disabled = await start(disabledVersion)
      const publicUrl = new URL('https://forms.example.test')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests }, rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: [
          createRespondentAnalyticsRoute({ database, requests: kernel.requests,
            selectEvents: kernel.services.use('analytics.select-events') as typeof selectPublishedAnalyticsEvents }),
          createRespondentSubmitRoute({ database, kernel, masterKey, publicUrl, guard: () => 'allow' }),
        ],
      })
      function post(session: typeof enabled, suffix: string, body: object, headers?: Record<string, string>) {
        return app.fetch(new Request(new URL(`/api/public/v1/sessions/${session.session.id}/${suffix}`, publicUrl), {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.token,
            'User-Agent': 'Android Mobile browser fixture', ...headers },
          body: JSON.stringify(body),
        }))
      }
      expect((await post(enabled, 'events', { events: [{ kind: 'view' }] }, { Authorization: '' })).status).toBe(401)
      expect((await post(enabled, 'events', { events: [{ kind: 'view' }] }, { Authorization: 'Bearer ' + disabled.token })).status).toBe(401)
      const rejected = await post(enabled, 'events', { events: [{ kind: 'view', value: 'private-test-answer' }] })
      expect(rejected.status).toBe(422)
      expect(await rejected.text()).not.toContain('private-test-answer')
      expect((await post(enabled, 'events', { events: Array.from({ length: 64 }, () => ({ kind: 'view', value: 'x'.repeat(300) })) })).status).toBe(413)
      expect((await post(disabled, 'events', { events: [{ kind: 'view' }] })).status).toBe(204)
      const expiry = () => pool.query('SELECT expires_at FROM core.respondent_sessions WHERE tenant_id = $1 AND id = $2', [tenantId, enabled.session.id])
      const before = await expiry()
      const response = await post(enabled, 'events', { events: [
        { kind: 'view' }, { kind: 'start' }, { kind: 'submit' },
        { kind: 'page_enter', pageId }, { kind: 'page_enter', pageId: newId('pg') },
        { kind: 'field_blur', nodeId: visible, durationMs: 120, hadError: false },
        { kind: 'field_focus', nodeId: sensitive }, { kind: 'field_focus', nodeId: excluded },
      ] })
      expect(response.status).toBe(204)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(await expiry()).toEqual(before)
      for (const header of ['Sec-GPC', 'DNT']) {
        const restricted = await post(enabled, 'events', { events: [
          { kind: 'view' }, { kind: 'start' }, { kind: 'field_focus', nodeId: visible },
        ] }, { [header]: '1' })
        expect(restricted.status).toBe(204)
      }
      const submission = await post(enabled, 'submit', { values: {}, visitedPages: [pageId], clientDurationMs: 1 })
      expect(submission.status, await submission.text()).toBe(200)
      expect((await post(enabled, 'events', { events: [{ kind: 'submit' }] }, { 'Sec-GPC': '1' })).status).toBe(204)

      const rows = await pool.query(`
        SELECT kind, page_id, node_id, duration_ms, had_error, session_id, form_version_id, locale, device, tableoid::regclass::text AS partition
        FROM plugin_analytics.events WHERE tenant_id = $1 ORDER BY kind
      `, [tenantId])
      expect(rows.map(row => row.kind)).toEqual(['field_blur', 'page_enter', 'start', 'submit', 'view', 'view', 'view'])
      expect(rows[0]).toMatchObject({ node_id: visible, duration_ms: 120, had_error: false, locale: 'en', device: 'mobile' })
      expect(rows[1]).toMatchObject({ page_id: pageId })
      expect(rows.filter(row => row.locale === 'und' && row.device === 'unknown').map(row => row.kind))
        .toEqual(['submit', 'view', 'view'])
      expect(rows.every(row => row.session_id === enabled.session.id && row.form_version_id === versionId
        && /^plugin_analytics\.events_\d{6}$/u.test(String(row.partition)))).toBe(true)
      await database.withTenant(newId('tnt'), async tx => {
        expect(await tx.query('SELECT kind FROM plugin_analytics.events WHERE tenant_id = $1', [tenantId])).toEqual([])
      })
    } finally { await kernel.stop() }
  })
})
