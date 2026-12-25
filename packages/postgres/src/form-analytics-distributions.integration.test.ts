import { fileURLToPath } from 'node:url'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runMigrations } from '@wrongform/kernel'
import { createDashboardRoutes, createFormResponseDistributionsRoute, createHttpApp, createSessionAuthenticator } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const plugin = { id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.35.0', trust: 'core' } as const
const analytics = { id: 'analytics', package: '@wrongform/plugin-analytics', version: '0.1.0', trust: 'core' } as const
const directory = fileURLToPath(new URL('../../../deploy', import.meta.url))

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('shows only masked counts for current authorized choice response cohorts', { timeout: 30_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runMigrations(pool, { plugins: [{ manifest: { ...analytics, dependsOn: {} },
      packageDirectory: fileURLToPath(new URL('../../../plugins/analytics', import.meta.url)) }] })
    const masterKey = Buffer.alloc(32, 127)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const kernel = await createWrongformKernel({
      directory, database, installationPool: pool, plugins: [plugin, analytics],
      corePackages: new Map([[plugin.id, plugin.package], [analytics.id, analytics.package]]),
      hookLogger: { warn() {}, error() {} },
    })
    try {
      expect(kernel.plugins.status(plugin.id)?.state).toBe('ready')
      expect(kernel.plugins.status(analytics.id)?.state).toBe('ready')
      await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,$2,true),($1,$3,true)', [tenantId, plugin.id, analytics.id])
      const [version, previous] = [newId('fv'), newId('fv')]
      const [single, double, repeat, multi, sensitive, excluded, commented] = [
        newId('nd'), newId('nd'), newId('nd'), newId('nd'), newId('nd'), newId('nd'), newId('nd'),
      ] as const
      const opts = ['common', 'second', 'rare', 'empty'].map(value => ({ value, label: { en: value.toUpperCase() } }))
      const base = emptySchema('en')
      const radio = { kind: 'field', type: 'core-fields/radio', typeVersion: 1, props: { options: opts }, layout: { span: 12 } }
      const schema = {
        ...base,
        pages: base.pages.map(page => ({ ...page, children: [single, double, repeat, sensitive, excluded, commented] })),
        settings: { ...base.settings, analytics: { enabled: true } },
        nodes: {
          [single]: { ...radio, id: single, key: 'choice', label: { en: 'Preference' } },
          [double]: { ...radio, id: double, key: 'pair', props: { options: opts.slice(0, 2) } },
          [sensitive]: { ...radio, id: sensitive, key: 'secret', sensitive: true },
          [excluded]: { ...radio, id: excluded, key: 'excluded', analytics: { exclude: true } },
          [commented]: { ...radio, id: commented, key: 'topics', type: 'core-fields/checkboxes-comment', props: { choices: opts } },
          [repeat]: { ...radio, id: repeat, kind: 'repeat', type: 'core-display/repeat', key: 'rows', props: {}, children: [multi] },
          [multi]: { ...radio, id: multi, key: 'multi', type: 'core-fields/checkboxes' },
        },
      }
      await pool.query(`
        INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
        VALUES ($1,$3,$4,1,$5::jsonb,'fixture',$6::jsonb,0,'test'), ($2,$3,$4,2,$5::jsonb,'fixture',$6::jsonb,0,'test')
      `, [previous, version, tenantId, formId, schema, { [plugin.id]: plugin.version }])
      await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, version])
      const rows = ['common', 'common', 'common', 'common', 'second', 'second', 'second', 'rare', 'off-list-marker'].map((choice, index) => ({
        id: newId('sub'), values: {
          choice, pair: index < 4 ? 'common' : index === 4 ? 'second' : null,
          rows: index < 5 ? [{ multi: ['common', ...(index < 3 ? ['second'] : [])] }, { multi: ['common', ...(index === 0 ? ['rare'] : [])] }] : [],
          secret: 'common', excluded: 'common', topics: { selected: index < 4 ? ['common', 'second'] : ['common'], comments: { rare: 'common' } },
        },
        deleted: false, anonymized: false,
      }))
      rows.push(
        { id: newId('sub'), values: { choice: 'common', pair: 'common', rows: [{ multi: ['common'] }], secret: 'common', excluded: 'common', topics: { selected: ['common'], comments: { rare: 'common' } } },
          deleted: true, anonymized: false },
        { id: newId('sub'), values: { choice: 'common', pair: 'common', rows: [{ multi: ['common'] }], secret: 'common', excluded: 'common', topics: { selected: ['common'], comments: { rare: 'common' } } },
          deleted: false, anonymized: true },
      )
      await pool.query(`
        INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, link_id, values, meta, deleted_at, anonymized_at)
        SELECT data->>'id', $1, $2, $3, position, 'lnk_public_' || $2, data->'values', '{}',
          CASE WHEN (data->>'deleted')::boolean THEN statement_timestamp() END,
          CASE WHEN (data->>'anonymized')::boolean THEN statement_timestamp() END
        FROM jsonb_array_elements($4::text::jsonb) WITH ORDINALITY AS fixture(data, position)
      `, [tenantId, formId, version, JSON.stringify(rows)])
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing tenant authorization')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, publicUrl: 'https://forms.example.test',
          authenticate: createSessionAuthenticator({ sessions: createIdentitySessions(database, { masterKey }), resolvePermissions }) },
        routes: [createFormResponseDistributionsRoute(kernel), ...createDashboardRoutes(kernel)],
      })
      const get = (search = '') => app.fetch(new Request(`https://forms.example.test/api/v1/forms/${formId}/analytics/responses${search}`,
        { headers: { cookie } }))
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'analytics:read') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      expect((await get()).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'submissions:read') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const response = await get()
      expect(response.status, await response.clone().text()).toBe(200)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(await response.json()).toEqual({
        version: 2, fields: [{ id: single, label: 'Preference' }, { id: double, label: 'pair' }, { id: multi, label: 'multi' }, { id: commented, label: 'topics' }],
        distribution: { fieldId: single, multiple: false, choices: [
          { label: 'COMMON', count: 4 }, { label: 'SECOND', count: 3 }, { label: 'RARE', count: null }, { label: 'EMPTY', count: null },
        ] },
      })
      expect(await (await get('?field=' + multi)).json()).toMatchObject({ distribution: { multiple: true, choices: [
        { label: 'COMMON', count: 5 }, { label: 'SECOND', count: 3 }, { label: 'RARE', count: null }, { label: 'EMPTY', count: null },
      ] } })
      expect(await (await get('?field=' + commented)).json()).toMatchObject({ distribution: { multiple: true, choices: [
        { label: 'COMMON', count: 9 }, { label: 'SECOND', count: 4 }, { label: 'RARE', count: null }, { label: 'EMPTY', count: null },
      ] } })
      expect(await (await get('?field=' + double)).json()).toMatchObject({ distribution: {
        choices: [{ label: 'COMMON', count: null }, { label: 'SECOND', count: null }],
      } })
      expect(await (await get('?version=1')).json()).toMatchObject({ version: 1, distribution: {
        choices: opts.map(({ label }) => ({ label: label.en, count: null })),
      } })
      expect((await get('?field=' + sensitive)).status).toBe(404)
      expect((await get('?field=' + excluded)).status).toBe(404)
      expect((await get('?from=2020-01-01')).status).toBe(422)
      const origin = 'https://forms.example.test'
      const dashboards = '/api/v1/dashboards'
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'analytics:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const created = await app.fetch(new Request(origin + dashboards, {
        method: 'POST', headers: { cookie, origin, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Choices', visibility: { kind: 'tenant' },
          widgets: [{ id: 'choice', type: 'analytics/distribution', config: { formId, fieldId: single, version: 2, chart: 'pie' } },
            { id: 'protected', type: 'analytics/distribution', config: { formId, fieldId: sensitive, version: 2, chart: 'bar' } }],
          layout: [{ widgetId: 'choice', x: 0, y: 0, w: 6, h: 4 }, { widgetId: 'protected', x: 6, y: 0, w: 6, h: 4 }],
        }),
      }))
      expect(created.status, await created.clone().text()).toBe(201)
      const widgetPath = created.headers.get('Location') + '/widgets/'
      const widget = (id: string) => app.fetch(new Request(origin + widgetPath + id, { headers: { cookie } }))
      const expected = { kind: 'distribution', title: 'Realtime form', fieldLabel: 'Preference', fieldId: single, version: 2, chart: 'pie', multiple: false,
        choices: [{ label: 'COMMON', count: 4 }, { label: 'SECOND', count: 3 }, { label: 'RARE', count: null }, { label: 'EMPTY', count: null }] }
      const distribution = await widget('choice')
      expect(distribution.headers.get('cache-control')).toBe('private, no-store')
      expect(await distribution.json()).toEqual(expected)
      expect((await widget('protected')).status).toBe(404)
      await pool.query('UPDATE core.forms SET current_version_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, previous])
      expect(await (await widget('choice')).json()).toEqual(expected)
      await pool.query("UPDATE core.roles SET permissions = array_remove(permissions, 'submissions:read') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      expect((await app.fetch(new Request(origin + created.headers.get('Location'), { headers: { cookie } }))).status).toBe(200)
      expect((await widget('choice')).status).toBe(404)
    } finally { await kernel.stop() }
  })
})
