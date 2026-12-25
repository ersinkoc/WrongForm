import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import {
  createFileAccessRoutes, createHttpApp, createLocalStorage, createResponseExportJob, createResponseExportRoutes, createRespondentSubmitRoute,
  createTenantAuthenticator, identifyAccessLink, loadDocumentPrintModel, startRespondentSession,
} from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://multiple-input.example.test'
const masterKey = Buffer.alloc(32, 43)
const fields = { id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.35.0', trust: 'core' } as const
const functions = { id: 'core-functions', package: '@wrongform/plugin-core-functions', version: '0.1.0', trust: 'core' } as const
const exportsCore = { id: 'exports-core', package: '@wrongform/plugin-exports-core', version: '0.2.0', trust: 'core' } as const
const directory = fileURLToPath(new URL('../../../deploy', import.meta.url))

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('validates, stores and exports the rows of multiple text, number, matrix and commented choice fields', { timeout: 30_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const plugins = [fields, functions, exportsCore]
    const kernel = await createWrongformKernel({
      directory, database, installationPool: pool, plugins,
      corePackages: new Map(plugins.map(plugin => [plugin.id, plugin.package])), hookLogger: { warn() {}, error() {} },
    })
    const root = await mkdtemp(join(tmpdir(), 'wrongform-multiple-input-test-'))
    try {
      for (const { id } of plugins) {
        expect(kernel.plugins.status(id)?.state).toBe('ready')
        await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,$2,true)', [tenantId, id])
      }
      await pool.query("UPDATE core.roles SET permissions = '{submissions:read,submissions:export}' WHERE id = $1", [roleId])
      const base = emptySchema('en')
      const [extra, names, amounts, care, topics, sales, views, versionId] = [newId('nd'), newId('nd'), newId('nd'), newId('nd'), newId('nd'), newId('nd'), newId('nd'), newId('fv')]
      const field = { kind: 'field', typeVersion: 1, layout: { span: 12 } }
      const schema = {
        ...base, pages: base.pages.map(page => ({ ...page, children: [extra, names, amounts, care, topics, sales, views] })),
        nodes: {
          [extra]: { ...field, id: extra, type: 'core-fields/toggle', key: 'extra', props: {} },
          [names]: { ...field, id: names, type: 'core-fields/multiple-text', key: 'names', label: { en: 'Names' }, props: { rows: [
            { value: 'first', label: { en: 'First child' } }, { value: 'second', label: { en: 'Second child' } }] } },
          [amounts]: { ...field, id: amounts, type: 'core-fields/multiple-number', key: 'amounts', label: { en: 'Quantities' }, props: { rows: [
            { value: 'apples', label: { en: 'Apples' }, required: true, min: 1, max: 10, decimals: 0, unit: 'kg' },
            { value: 'pears', label: { en: 'Pears' }, visible: 'extra == true' }] } },
          [care]: { ...field, id: care, type: 'core-fields/matrix', key: 'care', label: { en: 'Care' }, props: { multiple: true,
            rows: [{ value: 'home', label: { en: 'Home' } }, { value: 'school', label: { en: 'School' }, visible: 'extra == true' }],
            columns: [{ value: 'good', label: { en: 'Good' } }, { value: 'poor', label: { en: 'Poor' }, visible: 'extra == true' }] } },
          [sales]: { ...field, id: sales, type: 'core-fields/matrix-number', key: 'sales', label: { en: 'Sales' }, props: {
            rows: [{ value: 'apples', label: { en: 'Apples' }, max: 10, decimals: 1 }, { value: 'pears', label: { en: 'Pears' }, visible: 'extra == true' }],
            columns: [{ value: 'jan', label: { en: 'January' } }, { value: 'feb', label: { en: 'February' } }] } },
          [views]: { ...field, id: views, type: 'core-fields/matrix-dual', key: 'views', label: { en: 'Views' }, props: {
            rows: [{ value: 'price', label: { en: 'Price' } }], firstColumns: [{ value: 'low', label: { en: 'Low' } }],
            secondColumns: [{ value: 'good', label: { en: 'Good' } }] } },
          [topics]: { ...field, id: topics, type: 'core-fields/checkboxes-comment', key: 'topics', label: { en: 'Topics' }, props: { choices: [
            { value: 'price', label: { en: 'Price' }, comment: 'required' }, { value: 'speed', label: { en: 'Speed' } }] } },
        },
      }
      await pool.query(`
        INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
        VALUES ($1,$2,$3,1,$4::jsonb,'fixture',$5::jsonb,0,'fixture')
      `, [versionId, tenantId, formId, schema, { [fields.id]: fields.version, [functions.id]: functions.version }])
      const [form] = await pool.query(`UPDATE core.forms SET current_version_id = $3, status = 'published'
        WHERE tenant_id = $1 AND id = $2 RETURNING workspace_id`, [tenantId, formId, versionId])
      const workspaceId = v.string().parse(form?.workspace_id)
      const location = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'realtime-form' })
        ?? expect.unreachable('Expected the fixture link')
      const storage = { name: 'local', driver: createLocalStorage(root) }
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing authorization')
      const options = { database, kernel, storage, masterKey, publicUrl: origin }
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        security: { requests: kernel.requests, publicUrl: origin,
          authenticate: createTenantAuthenticator({ database, sessions: createIdentitySessions(database, { masterKey }), resolvePermissions }) },
        routes: [createRespondentSubmitRoute({ database, kernel, publicUrl: new URL(origin), masterKey, guard: () => 'allow',
          rejectedSpam: () => expect.unreachable('Unexpected spam'), failureLogger: { warn() {} } }), ...createResponseExportRoutes(options), ...createFileAccessRoutes(options)] })
      async function submit(values: Readonly<Record<string, unknown>>) {
        const started = await startRespondentSession({ database, location, expectedVersionId: versionId, now: new Date(),
          requestedLocale: null, acceptLanguage: null })
        if (started.kind !== 'started') return expect.unreachable('Expected a started session')
        return app.fetch(new Request(new URL(`/api/public/v1/sessions/${started.session.id}/submit`, origin), {
          method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${started.token}` },
          body: JSON.stringify({ values, visitedPages: schema.pages.map(page => page.id), clientDurationMs: 1 }),
        }))
      }
      for (const amounts of [undefined, {}, { apples: null }, { apples: 0 }, { apples: 1.5 }, { apples: '2' }, { apples: 2, unknown: 1 }]) {
        const rejected = await submit({ amounts })
        expect(rejected.status, JSON.stringify(amounts)).toBe(422)
        expect(await rejected.text()).toContain('amounts')
      }
      const unknownColumn = await submit({ amounts: { apples: 2 }, care: { home: ['unknown'] } })
      expect(unknownColumn.status).toBe(422)
      for (const topics of [{ selected: ['price'], comments: {} }, { selected: ['price'], comments: { price: ' ' } }, { selected: ['other'], comments: {} }]) {
        const rejected = await submit({ amounts: { apples: 2 }, topics })
        expect(rejected.status, JSON.stringify(topics)).toBe(422)
        expect(await rejected.text()).toContain('topics')
      }
      for (const [key, value] of [['sales', { apples: { jan: 11 } }], ['sales', { apples: { jan: 1.25 } }], ['sales', { apples: { mar: 1 } }],
        ['views', { price: { first: 'low' } }], ['views', { price: { first: 'good', second: 'good' } }]] as const) {
        const rejected = await submit({ amounts: { apples: 2 }, [key]: value })
        expect(rejected.status, JSON.stringify(value)).toBe(422)
        expect(await rejected.text()).toContain(key)
      }
      expect(await pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1', [tenantId])).toEqual([])
      const kept = v.object({ submissionId: v.string() }).parse(await (await submit({ extra: true, names: { second: 'Ada' }, amounts: { apples: 3, pears: 0.5 },
        care: { home: ['good', 'poor'], school: ['poor'] } })).json())
      expect((await submit({ extra: false, amounts: { apples: 4, pears: 9 }, care: { home: ['good', 'poor'], school: ['good'] },
        topics: { selected: ['price'], comments: { price: '5', speed: 'left behind' } },
        sales: { apples: { jan: 2.5 }, pears: { jan: 1 } }, views: { price: { first: 'low', second: 'good' } } })).ok).toBe(true)
      expect(await pool.query('SELECT values FROM core.submissions WHERE tenant_id = $1 ORDER BY number', [tenantId])).toEqual([
        { values: { extra: true, names: { first: null, second: 'Ada' }, amounts: { apples: 3, pears: 0.5 },
          care: { home: ['good', 'poor'], school: ['poor'] }, topics: null, sales: null, views: null } },
        { values: { extra: false, names: null, amounts: { apples: 4 }, care: { home: ['good'] },
          topics: { selected: ['price'], comments: { price: '5' } },
          sales: { apples: { jan: 2.5 } }, views: { price: { first: 'low', second: 'good' } } } },
      ])
      const model = await database.withTenant(tenantId, tx => loadDocumentPrintModel(tx, kernel, { tenantId, workspaceId, submissionId: kept.submissionId }))
      expect(model.state.nodes.get(amounts)?.value).toEqual({ apples: 3, pears: 0.5 })

      const headers = { origin, cookie, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' }
      const job = createResponseExportJob({ database, kernel, storage, progress: false, report: () => expect.unreachable('Export cleanup failure') })
      async function download(format: string) {
        const created = await app.fetch(new Request(new URL(`/api/v1/forms/${formId}/exports`, origin), {
          method: 'POST', headers, body: JSON.stringify({ format }) }))
        expect(created.status).toBe(202)
        const { id } = v.object({ id: v.string() }).parse(await created.json())
        await job.handle({ tenantId, exportId: id }, new AbortController().signal)
        const file = await app.fetch(new Request(new URL(`/api/v1/exports/${id}/content?tenant=${tenantId}`, origin), { headers }))
        expect(file.status).toBe(200)
        return file.text()
      }
      const csv = await download('csv')
      for (const column of ['Names · First child', 'Names · Second child', 'Quantities · Apples', 'Quantities · Pears', 'Care · Home', 'Care · School', 'Topics · Price · Comment', 'Sales · Pears · February', 'Views · Price · Satisfaction']) expect(csv).toContain(column)
      const json = await download('json')
      expect(json).toMatch(/"values\.sales\.cell\.apples\.jan":\s*2\.5/u)
      expect(json).toMatch(/"values\.views\.cell\.price\.second":\s*"good"/u)
      expect(json).toMatch(/"values\.topics\.comment\.price":\s*"5"/u)
      expect(json).toMatch(/"values\.names\.row\.first":\s*null/u)
      expect(json).toMatch(/"values\.names\.row\.second":\s*"Ada"/u)
      expect(json).toMatch(/"values\.amounts\.row\.pears":\s*0\.5/u)
    } finally { await kernel.stop(); await rm(root, { recursive: true, force: true }) }
  })
})
