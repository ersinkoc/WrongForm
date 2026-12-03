import { v } from '@oxog/vld'
import { choicePropsSchema, createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createRespondentDatasetRoute, createRespondentDataSourceRoute, identifyAccessLink,
  startRespondentSession } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('projects active dataset labels for a published session and preserves eligible selections', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 235)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, masterKey)
    const pluginId = 'dataset-fixture'
    const base = emptySchema('tr')
    const region = newId('nd')
    const city = newId('nd')
    const hidden = newId('nd')
    const node = { kind: 'field', type: pluginId + '/choice', typeVersion: 1, props: {}, layout: { span: 12 } }
    const source = { kind: 'dataset', datasetKey: 'cities', valueColumn: 'code', labelColumn: 'city', filter: '$row.country == region' }
    const schema = { ...base, pages: base.pages.map(page => ({ ...page, children: [region, city, hidden] })), nodes: {
      [region]: { ...node, id: region, key: 'region' },
      [city]: { ...node, id: city, key: 'city', props: { optionsSource: source } },
      [hidden]: { ...node, id: hidden, key: 'hidden', props: { optionsSource: source }, logic: { visible: 'false' } },
    } }
    const versionId = newId('fv')
    const datasetId = newId('ds')
    const columns = [
      { key: 'city', label: 'City', type: 'string' }, { key: 'code', label: 'Code', type: 'number' },
      { key: 'country', label: 'Country', type: 'string' }, { key: 'internal', label: 'Internal', type: 'string' },
    ]
    await pool.query(`INSERT INTO core.datasets (id, tenant_id, key, name, columns, row_key_column, active_version, row_count)
      VALUES ($1,$2,'cities','Cities',$3::text::jsonb,'code',1,3)`, [datasetId, tenantId, JSON.stringify(columns)])
    await pool.query('INSERT INTO core.dataset_versions (tenant_id, dataset_id, version, row_count) VALUES ($1,$2,1,3)', [tenantId, datasetId])
    await pool.query(`INSERT INTO core.dataset_rows (tenant_id, dataset_id, version, row_key, data) VALUES
      ($1,$2,1,'6','{"code":6,"city":"Ankara","country":"TR","internal":"private"}'),
      ($1,$2,1,'large','{"code":1e21,"city":"Sample","country":"TR","internal":"private"}'),
      ($1,$2,1,'372','{"code":372,"city":"Tallinn","country":"EE","internal":"private"}')`, [tenantId, datasetId])
    await pool.query(`INSERT INTO core.dataset_search (tenant_id, dataset_id, version, column_key, row_key, search_text)
      SELECT tenant_id, dataset_id, version, 'city', row_key, lower(data->>'city') FROM core.dataset_rows
      WHERE tenant_id = $1 AND dataset_id = $2`, [tenantId, datasetId])
    await pool.query("INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status) VALUES ($1,'1.0.0','core','{}','installed')", [pluginId])
    await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,$2,true)', [tenantId, pluginId])
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4,'fixture',$5,0,'test')`, [versionId, tenantId, formId, schema, { [pluginId]: '1.0.0' }])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
    const location = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'realtime-form' }) ?? expect.unreachable('Missing fixture link')
    const session = await startRespondentSession({ database, location, expectedVersionId: versionId, now: new Date(), requestedLocale: null, acceptLanguage: null })
    if (session.kind !== 'started') return expect.unreachable('Expected a respondent session')
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    const choiceField = { name: 'choice', kind: 'field', version: 1, exprType: 'string',
      propsSchema: choicePropsSchema, valueSchema: () => v.string() }
    kernel.registries.fields.registerForReload(pluginId, choiceField)
    try {
      const runtime = { database, kernel: { ...kernel, isCurrentPlugin: (id: string) => id === pluginId } }
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests }, rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: [createRespondentDatasetRoute(runtime), createRespondentDataSourceRoute(runtime)],
      })
      const send = (body: object, token: string | null = session.token) => app.fetch(new Request(
        'https://forms.example.test/api/public/v1/sessions/' + session.session.id + '/data-sources/core/dataset', {
          method: 'POST', headers: { ...(token && { Authorization: 'Bearer ' + token }), 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
      ), '192.0.2.19')
      const input = { path: ['city'], q: 'aN', values: { region: 'TR', city: '1e+21' } }
      expect((await send(input, null)).status).toBe(401)
      expect((await send({ ...input, path: ['region'] })).status).toBe(404)
      expect((await send({ ...input, path: ['hidden'] })).status).toBe(404)
      expect((await send({ ...input, datasetKey: 'private' })).status).toBe(422)
      const result = await send(input)
      expect(result.status).toBe(200)
      expect(result.headers.get('cache-control')).toBe('no-store')
      expect(await result.json()).toEqual([{ value: '1e+21', label: { tr: 'Sample' } }, { value: '6', label: { tr: 'Ankara' } }])
      expect(await (await send({ ...input, q: '', values: { region: 'EE', city: '6' } })).json())
        .toEqual([{ value: '372', label: { tr: 'Tallinn' } }])
      if (process.env.WRONGFORM_DATASET_SCALE_TEST === '1') {
        await pool.query(`INSERT INTO core.dataset_rows (tenant_id, dataset_id, version, row_key, data)
          SELECT $1,$2,1,lpad(i::text,6,'0'),jsonb_build_object('code', i, 'city', 'Office ' || lpad(i::text,6,'0'), 'country', 'TR')
          FROM generate_series(4_000,103_996) AS i`, [tenantId, datasetId])
        await pool.query(`INSERT INTO core.dataset_search (tenant_id, dataset_id, version, column_key, row_key, search_text)
          SELECT tenant_id, dataset_id, version, 'city', row_key, lower(data->>'city') FROM core.dataset_rows
          WHERE tenant_id = $1 AND dataset_id = $2 AND data->>'city' LIKE 'Office %'`, [tenantId, datasetId])
        await pool.query('ANALYZE core.dataset_search')
        const durations: number[] = []
        for (let i = 0; i < 24; i++) {
          const time = performance.now()
          const response = await send({ path: ['city'], q: 'Office 010' + String(10 + i), values: { region: 'TR' } })
          expect(response.status).toBe(200)
          expect(await response.json()).toHaveLength(10)
          durations.push(performance.now() - time)
        }
        durations.sort((a, b) => a - b)
        const p95 = durations[Math.ceil(durations.length * .95) - 1] ?? Infinity
        process.stdout.write(`Respondent dataset endpoint over 100,000 rows, P95 ${p95.toFixed(2)} ms\n`)
        expect(p95).toBeLessThan(150)
        const broad = await send({ path: ['city'], q: 'Office', values: { region: 'TR' } })
        expect(broad.status).toBe(200)
        expect(await broad.json()).toHaveLength(1_000)
      }
      await pool.query('UPDATE core.datasets SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenantId, datasetId])
      expect((await send(input)).status).toBe(404)
    } finally { await kernel.stop() }
  })
}, 45_000)
