import { fileURLToPath } from 'node:url'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runMigrations } from '@wrongform/kernel'
import type { JobExecution } from '@wrongform/kernel'
import { createFormAnalyticsRoutes, createHttpApp, createSessionAuthenticator, startAnalyticsRollupWorker } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const analytics = {
  manifest: { id: 'analytics', version: '0.1.0', dependsOn: {} },
  packageDirectory: fileURLToPath(new URL('../../../plugins/analytics', import.meta.url)),
}
const day = '2026-03-05'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('reconciles analytics with raw interactions under publication and workspace filters', { timeout: 25_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runMigrations(pool, { plugins: [analytics] })
    const masterKey = Buffer.alloc(32, 127)
    const { database, tenantId, formId, roleId, cookie } = await seedRealtimeForm(pool, masterKey)
    const hidden = newId('ws')
    const restrictedForm = newId('frm')
    const otherTenant = newId('tnt')
    const otherWorkspace = newId('ws')
    const otherForm = newId('frm')
    const pageId = newId('pg')
    const nodeId = newId('nd')
    const versions = [newId('fv'), newId('fv')] as const
    const abandoned = [newId('rs'), newId('rs')] as const
    function append(version: string, session: string, time: string, events: readonly object[], locale = 'en', device = 'desktop') {
      return database.withTenant(tenantId, tx => tx.query(
        'SELECT plugin_analytics.append_events($1, $2, $3, $4, $5, $6::text::jsonb, $7, $8)',
        [tenantId, formId, version, session, new Date(day + time), JSON.stringify(events), locale, device],
      ))
    }
    await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1, 'other-team', 'Other team', 'active', 'realtime-test')", [otherTenant])
    await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,'Restricted'), ($3,$4,'Other')",
      [hidden, tenantId, otherWorkspace, otherTenant])
    await pool.query(`
      INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
      SELECT $3, tenant_id, $4, 'Restricted', 'restricted', status, draft_schema, created_by
      FROM core.forms WHERE tenant_id = $1 AND id = $2
      UNION ALL
      SELECT $5, $6, $7, 'Other tenant', 'other-form', status, draft_schema, created_by
      FROM core.forms WHERE tenant_id = $1 AND id = $2
    `, [tenantId, formId, restrictedForm, hidden, otherForm, otherTenant, otherWorkspace])
    for (const [index, version] of versions.entries()) {
      const base = emptySchema('en')
      const schema = {
        ...base,
        pages: [{ id: pageId, title: { en: 'Contact details' }, children: [nodeId] }],
        nodes: { [nodeId]: { id: nodeId, kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {},
          key: 'name', label: { en: index === 0 ? 'Full name' : 'Contact name' }, layout: { span: 12 } } },
      }
      await pool.query(`
        INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
        VALUES ($1, $2, $3, $4, $5::jsonb, 'fixture', '{}', 0, 'test')
      `, [version, tenantId, formId, index + 1, schema])
      const session = abandoned[index] ?? expect.unreachable('Expected one abandoned session per publication')
      await append(version, session, 'T10:00:00Z', [
        { kind: 'view' }, { kind: 'view' }, { kind: 'start' }, { kind: 'start' }, { kind: 'page_enter', pageId },
        { kind: 'field_focus', nodeId }, { kind: 'field_blur', nodeId, durationMs: 200, hadError: true },
        { kind: 'validation_error', nodeId, code: 'core.required' }, { kind: 'page_leave', pageId, durationMs: 500 },
        { kind: 'abandon', pageId },
      ])
      await append(version, newId('rs'), 'T11:00:00Z', [{ kind: 'view' }, { kind: 'start' }, { kind: 'submit' }, { kind: 'submit' }])
    }
    await append(versions[1], newId('rs'), 'T12:00:00Z', [{ kind: 'view' }], 'tr', 'mobile')
    let handleRollup: ((job: JobExecution) => Promise<void>) | undefined
    const stopWorker = await startAnalyticsRollupWorker({
      async ensureQueue() {},
      async configureCron() {},
      async work(_queue, handle) {
        handleRollup = handle
        return async () => {}
      },
    }, database, true)
    const run = handleRollup ?? expect.unreachable('Expected a daily rollup job')
    const rollup = () => run({ id: 'form-analytics', data: { kind: 'cron' }, signal: new AbortController().signal })
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing tenant authorization')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions: createIdentitySessions(database, { masterKey }), resolvePermissions }) },
        routes: createFormAnalyticsRoutes(kernel),
      })
      const get = (resource: string, id = formId, auth = true) => app.fetch(new Request(
        `https://forms.example.test/api/v1/forms/${id}/analytics/${resource}`, { headers: auth ? { cookie } : {} },
      ))
      const dates = `from=${day}&to=${day}`
      expect((await get('funnel?' + dates, formId, false)).status).toBe(401)
      expect((await get('funnel?' + dates)).status).toBe(403)
      await pool.query(`
        INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
        SELECT 'analytics-grant', tenant_id, workspace_id, 'role', $3, ARRAY['analytics:read']
        FROM core.forms WHERE tenant_id = $1 AND id = $2
      `, [tenantId, formId, roleId])
      expect((await get('fields?' + dates, restrictedForm)).status).toBe(403)
      expect((await get('funnel?' + dates, otherForm)).status).toBe(404)
      expect((await get('funnel?from=2025-01-01&to=2026-03-05')).status).toBe(422)
      expect((await get('fields?from=2026-03-05')).status).toBe(422)
      expect((await get('funnel?' + dates + '&version=2147483648')).status).toBe(422)
      expect(await (await get('funnel?' + dates)).json()).toMatchObject({ totals: { views: 0, starts: 0, submissions: 0 } })
      await rollup()
      const response = await get('funnel?' + dates)
      expect(response.status, await response.clone().text()).toBe(200)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(await response.json()).toMatchObject({
        title: 'Realtime form', from: day, to: day, totals: { views: 5, starts: 4, submissions: 2 },
        days: [{ day, views: 5, starts: 4, submissions: 2 }], availableVersions: [2, 1],
        versions: [{ version: 2, views: 3, starts: 2, submissions: 1 }, { version: 1, views: 2, starts: 2, submissions: 1 }],
        devices: [{ device: 'desktop', views: 4, starts: 4, submissions: 2 }, { device: 'mobile', views: 1, starts: 0, submissions: 0 }],
        locales: [{ locale: 'en', views: 4, starts: 4, submissions: 2 }, { locale: 'tr', views: 1, starts: 0, submissions: 0 }],
      })
      expect(await (await get('funnel?' + dates + '&version=1')).json()).toMatchObject({ totals: { views: 2, starts: 2, submissions: 1 } })
      expect(await (await get('fields?' + dates)).json()).toMatchObject({
        pages: [{ id: pageId, label: 'Contact details', entries: 2, exits: 2, durationMs: 1_000, abandons: 2 }],
        fields: [{ id: nodeId, label: 'Contact name', focuses: 2, blurs: 2, durationMs: 400, errorBlurs: 2, validationErrors: 2, abandons: 2 }],
      })
      expect(await (await get('fields?' + dates + '&version=1')).json()).toMatchObject({
        fields: [{ id: nodeId, label: 'Full name', focuses: 1, durationMs: 200 }],
      })

      await append(versions[1], abandoned[1], 'T13:00:00Z', [{ kind: 'submit' }])
      await rollup()
      await rollup()
      // The report reader needs the aggregates, even when it cannot read the raw events.
      await pool.query('REVOKE SELECT ON plugin_analytics.events FROM wrongform_app')
      await expect(database.withTenant(tenantId, tx => tx.query('SELECT 1 FROM plugin_analytics.events LIMIT 0')))
        .rejects.toMatchObject({ code: '42501' })
      expect(await (await get('funnel?' + dates)).json()).toMatchObject({
        totals: { views: 5, starts: 4, submissions: 3 },
        versions: [{ version: 2, submissions: 2 }, { version: 1, submissions: 1 }],
      })
      expect(await (await get('fields?' + dates + '&version=2')).json()).toMatchObject({
        pages: [{ id: pageId, entries: 1, exits: 1, durationMs: 500, abandons: 0 }],
        fields: [{ id: nodeId, focuses: 1, blurs: 1, durationMs: 200, errorBlurs: 1, validationErrors: 1, abandons: 0 }],
      })
      expect(await (await get('fields?' + dates + '&version=1')).json()).toMatchObject({
        pages: [{ id: pageId, abandons: 1 }], fields: [{ id: nodeId, abandons: 1 }],
      })
    } finally {
      await stopWorker()
      await kernel.stop()
    }
  })
})
