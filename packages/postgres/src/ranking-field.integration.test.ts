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

const origin = 'https://ranking.example.test'
const masterKey = Buffer.alloc(32, 41)
const fields = { id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.34.0', trust: 'core' } as const
const functions = { id: 'core-functions', package: '@wrongform/plugin-core-functions', version: '0.1.0', trust: 'core' } as const
const exportsCore = { id: 'exports-core', package: '@wrongform/plugin-exports-core', version: '0.2.0', trust: 'core' } as const
const directory = fileURLToPath(new URL('../../../deploy', import.meta.url))

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('stores, evaluates and exports a ranking and rejects invalid orders', { timeout: 30_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const plugins = [fields, functions, exportsCore]
    const kernel = await createWrongformKernel({
      directory, database, installationPool: pool, plugins,
      corePackages: new Map(plugins.map(plugin => [plugin.id, plugin.package])), hookLogger: { warn() {}, error() {} },
    })
    const root = await mkdtemp(join(tmpdir(), 'wrongform-ranking-test-'))
    try {
      for (const { id } of plugins) {
        expect(kernel.plugins.status(id)?.state).toBe('ready')
        await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,$2,true)', [tenantId, id])
      }
      await pool.query("UPDATE core.roles SET permissions = '{submissions:read,submissions:export}' WHERE id = $1", [roleId])
      const base = emptySchema('en')
      const [rank, reason, versionId] = [newId('nd'), newId('nd'), newId('fv')]
      const field = { kind: 'field', typeVersion: 1, layout: { span: 12 } }
      const schema = {
        ...base, pages: base.pages.map(page => ({ ...page, children: [rank, reason] })),
        nodes: {
          [rank]: { ...field, id: rank, type: 'core-fields/ranking', key: 'priority', label: { en: 'Priorities' }, logic: { required: true }, props: {
            options: ['Speed', 'Price', 'Support'].map(label => ({ value: label.toLowerCase(), label: { en: label } })), maxRank: 2 } },
          [reason]: { ...field, id: reason, type: 'core-fields/text', key: 'reason', props: {}, logic: { visible: 'first(priority) == "support"' } },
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
      for (const priority of [['speed', 'speed'], ['speed', 'unknown'], ['speed'], ['speed', 'price', 'support'], [], undefined]) {
        const rejected = await submit({ priority })
        expect(rejected.status, JSON.stringify(priority)).toBe(422)
        expect(await rejected.text()).toContain('priority')
      }
      expect(await pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1', [tenantId])).toEqual([])
      const kept = v.object({ submissionId: v.string() }).parse(await (await submit({ priority: ['support', 'speed'], reason: 'Needs help' })).json())
      expect((await submit({ priority: ['price', 'support'], reason: 'Must be dropped' })).ok).toBe(true)
      expect(await pool.query('SELECT values FROM core.submissions WHERE tenant_id = $1 ORDER BY number', [tenantId])).toEqual([
        { values: { priority: ['support', 'speed'], reason: 'Needs help' } }, { values: { priority: ['price', 'support'] } },
      ])
      const model = await database.withTenant(tenantId, tx => loadDocumentPrintModel(tx, kernel, { tenantId, workspaceId, submissionId: kept.submissionId }))
      expect(model.state.nodes.get(reason)?.visible).toBe(true)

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
      expect(csv).toContain('Priorities · Rank 1')
      expect(csv).toContain('Priorities · Rank 2')
      expect(csv).toMatch(/Support.{1,3}Speed/u)
      expect(csv).toMatch(/Price.{1,3}Support/u)
      const json = await download('json')
      expect(json).toMatch(/"values\.priority\.rank\.1":\s*"Support"/u)
      expect(json).toMatch(/"values\.priority\.rank\.2":\s*"Speed"/u)
    } finally { await kernel.stop(); await rm(root, { recursive: true, force: true }) }
  })
})
