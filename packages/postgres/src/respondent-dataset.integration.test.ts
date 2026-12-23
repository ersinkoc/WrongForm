import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { choicePropsSchema, createIdentitySessions, createOpaqueToken, createRateLimiter, digestOpaqueToken, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createRespondentDatasetRoute, createRespondentDataSourceRoute, identifyAccessLink,
  createRespondentSubmitRoute, createRespondentEditRoutes, createSessionAuthenticator, createSubmissionDetailRoute, createSubmissionEditOptionsRoute, createSubmissionMetadataRoute, startRespondentSession } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

async function fixture(pool: Parameters<typeof seedRealtimeForm>[0]) {
  await runCoreMigrations(pool)
  const masterKey = Buffer.alloc(32, 235)
  const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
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
  const runtime = { database, kernel: { ...kernel, isCurrentPlugin: (id: string) => id === pluginId } }
  const submit = createRespondentSubmitRoute({ ...runtime, masterKey, publicUrl: new URL('https://forms.example.test'), guard: () => 'allow' })
  const app = createHttpApp({
    version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
    security: { requests: kernel.requests }, rateLimiter: createRateLimiter(database, { secret: masterKey }),
    routes: [createRespondentDatasetRoute(runtime), createRespondentDataSourceRoute(runtime), submit],
  })
  const request = (suffix: string, body: object, token: string | null = session.token) => app.fetch(new Request(
    'https://forms.example.test/api/public/v1/sessions/' + session.session.id + suffix, {
      method: 'POST', headers: { ...(token && { Authorization: 'Bearer ' + token }), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  ), '192.0.2.19')
  const send = (body: object, token?: string | null) => request('/data-sources/core/dataset', body, token)
  const sendSubmission = (values: Readonly<Record<string, unknown>>) => request('/submit', { values, visitedPages: [], clientDurationMs: 1 })
  return { kernel, send, sendSubmission, tenantId, datasetId, pluginId, runtime, formId, versionId, city, roleId, cookie, csrfToken, masterKey }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('projects active dataset labels for a published session and preserves eligible selections', async () => {
  await withTestDatabase(async ({ pool }) => {
    const { kernel, send, tenantId, datasetId } = await fixture(pool)
    try {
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

function latch() {
  let done = () => {}
  const promise = new Promise<void>(resolve => { done = resolve })
  return { promise, release: () => { done() } }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('validates submitted selections and rejects a concurrent dataset version change', async () => {
  await withTestDatabase(async ({ pool }) => {
    const { kernel, sendSubmission, tenantId, datasetId, pluginId } = await fixture(pool)
    const checked = latch()
    const commit = latch()
    let inFlight: Promise<Response> | undefined
    try {
      const invalid = await sendSubmission({ region: 'TR', city: '372' })
      expect(invalid.status).toBe(422)
      expect(await invalid.json()).toMatchObject({ issues: [{ code: 'validation.dataset_option', path: ['city'] }] })
      expect((await sendSubmission({ region: 'TR', city: 'invalid' })).status).toBe(422)
      expect((await sendSubmission({ region: 'TR', city: 6 })).status).toBe(422)
      const accepted = await sendSubmission({ region: 'TR', city: '1e+21' })
      expect(accepted.status).toBe(200)
      kernel.hooks.on({ id: pluginId, trust: 'core' }, 'submission.validate', async () => {
        checked.release()
        await commit.promise
      })
      inFlight = sendSubmission({ region: 'TR', city: '6' })
      await Promise.race([checked.promise, inFlight.then(() => { throw new Error('Expected to validate the current dataset first') })])
      await pool.transaction(async tx => {
        await tx.query('INSERT INTO core.dataset_versions (tenant_id, dataset_id, version, row_count) VALUES ($1,$2,2,0)', [tenantId, datasetId])
        await tx.query('UPDATE core.datasets SET active_version = 2, row_count = 0, revision = revision + 1 WHERE tenant_id = $1 AND id = $2', [tenantId, datasetId])
      })
      commit.release()
      const stale = await inFlight
      expect(stale.status).toBe(409)
      expect(await stale.json()).toMatchObject({ code: 'conflict.submission_stale' })
      expect((await sendSubmission({ region: 'TR', city: '6' })).status).toBe(422)
      expect(await pool.query('SELECT "values" FROM core.submissions WHERE tenant_id = $1', [tenantId]))
        .toEqual([{ values: { region: 'TR', city: '1e+21' } }])
    } finally {
      commit.release()
      await inFlight?.catch(() => undefined)
      await kernel.stop()
    }
  })
}, 25_000)


test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('searches and saves response dataset options against the same published field', async () => {
  await withTestDatabase(async ({ pool }) => {
    const { kernel, runtime, sendSubmission, tenantId, formId, roleId, cookie, csrfToken, masterKey } = await fixture(pool)
    try {
      const result = await sendSubmission({ region: 'TR', city: '6' })
      expect(result.status).toBe(200)
      const { submissionId } = v.object({ submissionId: v.string() }).parse(await result.json())
      const newVersion = newId('fv')
      await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
        VALUES ($1,$2,$3,2,$4::jsonb,'empty','{}',0,'test')`, [newVersion, tenantId, formId, emptySchema('tr')])
      await pool.query('UPDATE core.forms SET current_version_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, newVersion])
      await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read','submissions:edit'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing authorization service')
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions: createIdentitySessions(runtime.database, { masterKey }), resolvePermissions }) },
        rateLimiter: createRateLimiter(runtime.database, { secret: masterKey }),
        routes: [createSubmissionDetailRoute(runtime.kernel), createSubmissionEditOptionsRoute(runtime.kernel), createSubmissionMetadataRoute(runtime.kernel, runtime.database),
          ...createRespondentEditRoutes(runtime.database, runtime.kernel)] })
      const token = createOpaqueToken()
      await pool.query(`UPDATE core.submissions SET edit_token_hash = $3, edit_token_expires_at = now() + interval '1 hour'
        WHERE tenant_id = $1 AND id = $2`, [tenantId, submissionId, digestOpaqueToken(token)])
      const url = 'https://forms.example.test/api/v1/submissions/' + submissionId
      const read = () => app.fetch(new Request(url, { headers: { cookie } }))
      const tag = (await read()).headers.get('etag') ?? expect.unreachable('Missing response revision')
      const send = (method: 'POST' | 'PATCH', suffix: string, body: object) => app.fetch(new Request(url + suffix, {
        method, headers: { cookie, 'x-wf-csrf': csrfToken, 'content-type': 'application/json', 'if-match': tag }, body: JSON.stringify(body),
      }))
      const search = (body: object) => send('POST', '/edit-options', body)
      const input = { path: ['city'], q: 'sample', values: {} }
      const publicEdit = 'https://forms.example.test/api/public/v1/response-edit'
      const publicOptions = (body: object, revision = tag, credential = token) => app.fetch(new Request(publicEdit + '/options', {
        method: 'POST', headers: { authorization: 'Bearer ' + credential, 'content-type': 'application/json', 'if-match': revision }, body: JSON.stringify(body),
      }))
      expect((await publicOptions(input, tag, createOpaqueToken())).status).toBe(401)
      const choices = await publicOptions(input)
      expect(choices.status).toBe(200)
      expect(await choices.json()).toEqual([{ value: '6', label: { tr: 'Ankara' } }, { value: '1e+21', label: { tr: 'Sample' } }])
      expect((await publicOptions({ ...input, path: ['hidden'] })).status).toBe(404)
      const options = await search(input)
      expect(options.status).toBe(200)
      expect(options.headers.get('cache-control')).toBe('no-store')
      expect(await options.json()).toEqual([{ value: '6', label: { tr: 'Ankara' } }, { value: '1e+21', label: { tr: 'Sample' } }])
      expect((await search({ ...input, path: ['hidden'] })).status).toBe(404)
      expect((await send('PATCH', '', { values: { city: '372' } })).status).toBe(422)
      expect((await send('PATCH', '', { values: { city: '1e+21' } })).status).toBe(200)
      expect((await search(input)).status).toBe(409)
      expect((await publicOptions(input)).status).toBe(409)
      const latestRevision = (await read()).headers.get('etag') ?? expect.unreachable('Missing updated revision')
      const updated = await app.fetch(new Request(publicEdit, {
        method: 'PUT', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', 'if-match': latestRevision },
        body: JSON.stringify({ values: { city: '6' } }),
      }))
      expect(updated.status).toBe(200)
      expect(await (await read()).json()).toMatchObject({ values: { region: 'TR', city: '6' } })
    } finally { await kernel.stop() }
  })
}, 25_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('uses the pinned function for dataset visibility and fails closed on script errors', async () => {
  await withTestDatabase(async ({ pool }) => {
    const { kernel, send, tenantId, formId, versionId, city } = await fixture(pool)
    try {
      const script = newId('tsc')
      const sources = ['export default () => true', 'export default () => { throw new Error("private") }']
      const hash = (source: string) => createHash('sha256').update(source).digest('hex')
      await pool.query(`
        INSERT INTO core.tenant_scripts (id, tenant_id, kind, name, created_by)
        SELECT $1, tenant_id, 'function', 'show_city', created_by FROM core.forms WHERE tenant_id = $2 AND id = $3
      `, [script, tenantId, formId])
      for (const [index, source] of sources.entries()) {
        await pool.query(`
          INSERT INTO core.tenant_script_versions (tenant_id, script_id, version, source, source_hash, created_by)
          SELECT tenant_id, id, $3, $4, $5, created_by FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2
        `, [tenantId, script, index + 1, source, hash(source)])
      }
      await pool.query("UPDATE core.tenant_scripts SET status = 'active', active_version = 2 WHERE tenant_id = $1 AND id = $2", [tenantId, script])
      const pin = (index: number) => pool.query(`
        UPDATE core.form_versions SET script_lock = $3::jsonb, schema = jsonb_set(schema, $4::text[], $5::jsonb)
        WHERE tenant_id = $1 AND id = $2
      `, [tenantId, versionId, { 'tenant.show_city': { id: script, version: index + 1, sourceHash: hash(sources[index] ?? '') } },
        ['nodes', city, 'logic'], { visible: 'tenant.show_city()' }])
      await pin(0)
      const input = { path: ['city'], q: 'aN', values: { region: 'TR' } }
      const accepted = await send(input)
      expect(accepted.status).toBe(200)
      expect(await accepted.json()).toEqual([{ value: '6', label: { tr: 'Ankara' } }])
      await pin(1)
      const failure = await send(input)
      expect(failure.status).toBe(503)
      expect(await failure.text()).not.toContain('private')
    } finally { await kernel.stop() }
  })
})
