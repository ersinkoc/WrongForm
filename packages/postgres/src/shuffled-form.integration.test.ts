import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createFileAccessRoutes, createFormPublicationRoutes, createHttpApp, createLocalStorage, createResponseExportJob, createResponseExportRoutes,
  createRespondentStartRoute, createRespondentSubmitRoute, createSubmissionDetailRoute, createTenantAuthenticator } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://shuffled-form.example.test'
const masterKey = Buffer.alloc(32, 48)
const fields = { id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.35.0', trust: 'core' } as const
const exportsCore = { id: 'exports-core', package: '@wrongform/plugin-exports-core', version: '0.2.0', trust: 'core' } as const
const directory = fileURLToPath(new URL('../../../deploy', import.meta.url))
const startedSchema = v.object({ sessionToken: v.string(), bootstrap: v.object({ session: v.object({ id: v.string() }) }) })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('stores and exports a shuffled form in its original order and offers the seen order to readers', { timeout: 30_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const plugins = [fields, exportsCore]
    const kernel = await createWrongformKernel({
      directory, database, installationPool: pool, plugins,
      corePackages: new Map(plugins.map(plugin => [plugin.id, plugin.package])), hookLogger: { warn() {}, error() {} },
    })
    const root = await mkdtemp(join(tmpdir(), 'wrongform-shuffled-form-test-'))
    try {
      for (const { id } of plugins) await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,$2,true)', [tenantId, id])
      await pool.query("UPDATE core.roles SET permissions = '{forms:publish,submissions:read,submissions:export}' WHERE id = $1", [roleId])
      const [first, second] = [newId('nd'), newId('nd')]
      const pageIds = [newId('pg'), newId('pg')]
      const base = emptySchema('en')
      const options = ['red', 'green', 'blue'].map(value => ({ value, label: { en: value } }))
      const field = (id: string, key: string, props: object) => ({ id, kind: 'field', type: 'core-fields/radio', typeVersion: 1, key,
        label: { en: key }, props, layout: { span: 12 } })
      const plain = { ...base, settings: { ...base.settings, mode: 'wizard', antiAbuse: { ...base.settings.antiAbuse, pow: 'off' } },
        pages: [{ id: pageIds[0], children: [first] }, { id: pageIds[1], children: [second] }],
        nodes: { [first]: field(first, 'first', { options }), [second]: field(second, 'second', { options }) } }
      const shuffled = { ...plain, settings: { ...plain.settings, shufflePages: true }, nodes: { ...plain.nodes,
        [first]: field(first, 'first', { options: options.with(2, { ...options[2]!, ...{ pinned: true } }), shuffle: true }) } }
      const flowing = { ...shuffled, pages: shuffled.pages.with(0, { ...shuffled.pages[0]!, ...{ next: [{ when: 'first == "red"', goto: '$submit' }] } }) }

      const storage = { name: 'local', driver: createLocalStorage(root) }
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing authorization')
      const routeOptions = { database, kernel, storage, masterKey, publicUrl: origin }
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        security: { requests: kernel.requests, publicUrl: origin,
          authenticate: createTenantAuthenticator({ database, sessions: createIdentitySessions(database, { masterKey }), resolvePermissions }) },
        routes: [...createFormPublicationRoutes(kernel), createSubmissionDetailRoute(kernel), createRespondentStartRoute({ database, kernel }),
          createRespondentSubmitRoute({ database, kernel, publicUrl: new URL(origin), masterKey, guard: () => 'allow',
            rejectedSpam: () => expect.unreachable('Unexpected spam'), failureLogger: { warn() {} } }),
          ...createResponseExportRoutes(routeOptions), ...createFileAccessRoutes(routeOptions)] })
      const account = { origin, cookie, 'x-wf-csrf': csrfToken }
      const get = (path: string) => app.fetch(new Request(new URL(path, origin), { headers: account }))
      const post = (path: string, body: unknown, headers: Record<string, string> = account) => app.fetch(new Request(new URL(path, origin), {
        method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }))
      let rev = 5
      async function publish(schema: Readonly<Record<string, unknown>>) {
        rev += 1
        await pool.query('UPDATE core.forms SET draft_schema = $3::jsonb, draft_rev = $4 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, schema, rev])
        return post(`/api/v1/forms/${formId}/publish`, { expectedDraftRev: rev })
      }
      async function answer(values: object, visitedPages: readonly (string | undefined)[]) {
        const started = await post('/api/public/v1/sessions', { link: { tenantSlug: 'realtime-test', slug: 'realtime-form' }, locale: 'en' }, {})
        expect(started.status).toBe(201)
        const { sessionToken, bootstrap: { session } } = startedSchema.parse(await started.json())
        const saved = await post(`/api/public/v1/sessions/${session.id}/submit`, { values, visitedPages, clientDurationMs: 1 },
          { authorization: `Bearer ${sessionToken}` })
        expect(saved.status).toBe(200)
        return { sessionId: session.id, id: v.object({ submissionId: v.string() }).parse(await saved.json()).submissionId }
      }

      const rejected = await publish(flowing)
      expect(rejected.status).toBe(422)
      expect(await rejected.json()).toMatchObject({ issues: [{ code: 'page.shuffle_flow', path: ['pages', 0, 'next'] }] })

      expect((await publish(plain)).status).toBe(201)
      const ordered = await answer({ first: 'red', second: 'blue' }, pageIds)
      const ordinary = await get(`/api/v1/submissions/${ordered.id}`)
      expect(ordinary.status).toBe(200)
      expect(await ordinary.json()).not.toHaveProperty('shuffleSeed')

      expect((await publish(shuffled)).status).toBe(201)
      // The respondent can see the second page first.
      const seen = await answer({ first: 'green', second: 'red' }, pageIds.toReversed())
      const detail = await get(`/api/v1/submissions/${seen.id}`)
      expect(await detail.json()).toMatchObject({ shuffleSeed: seen.sessionId, values: { first: 'green', second: 'red' },
        publication: { schema: { pages: shuffled.pages, nodes: shuffled.nodes } } })

      const created = await post(`/api/v1/forms/${formId}/exports`, { format: 'csv' })
      expect(created.status).toBe(202)
      const { id } = v.object({ id: v.string() }).parse(await created.json())
      const job = createResponseExportJob({ database, kernel, storage, progress: false, report: () => expect.unreachable('Export cleanup failure') })
      await job.handle({ tenantId, exportId: id }, new AbortController().signal)
      const csv = await (await get(`/api/v1/exports/${id}/content?tenant=${tenantId}`)).text()
      const lines = csv.trim().split(/\r?\n/u)
      expect(lines[0]).toMatch(/first.*second/u)
      expect(lines).toHaveLength(3)
      expect(csv).toMatch(/red.*blue/u)
      expect(csv).toMatch(/green.*red/u)
    } finally { await kernel.stop(); await rm(root, { recursive: true, force: true }) }
  })
})
