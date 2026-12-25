import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createFileAccessRoutes, createFormPublicationRoutes, createHttpApp, createLocalStorage, createResponseExportJob, createResponseExportRoutes,
  createRespondentStartRoute, createRespondentSubmitRoute, createTenantAuthenticator } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://score-field.example.test'
const masterKey = Buffer.alloc(32, 49)
const fields = { id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.35.0', trust: 'core' } as const
const exportsCore = { id: 'exports-core', package: '@wrongform/plugin-exports-core', version: '0.2.0', trust: 'core' } as const
const directory = fileURLToPath(new URL('../../../deploy', import.meta.url))
const startedSchema = v.object({ sessionToken: v.string(), bootstrap: v.object({ session: v.object({ id: v.string() }) }) })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('calculates a score on the server, shows its result after submission and exports both', { timeout: 30_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const plugins = [fields, exportsCore]
    const kernel = await createWrongformKernel({
      directory, database, installationPool: pool, plugins,
      corePackages: new Map(plugins.map(plugin => [plugin.id, plugin.package])), hookLogger: { warn() {}, error() {} },
    })
    const root = await mkdtemp(join(tmpdir(), 'wrongform-score-field-test-'))
    try {
      for (const { id } of plugins) await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,$2,true)', [tenantId, id])
      await pool.query("UPDATE core.roles SET permissions = '{forms:publish,submissions:read,submissions:export}' WHERE id = $1", [roleId])
      const [color, trust, score, note] = [newId('nd'), newId('nd'), newId('nd'), newId('nd')]
      const base = emptySchema('en')
      const options = ['red', 'green'].map(value => ({ value, label: { en: value } }))
      const field = (id: string, type: string, props: object, extra: object = {}) => ({ id, kind: 'field', type: `core-fields/${type}`, typeVersion: 1,
        key: extra && 'key' in extra ? extra.key : type, props, layout: { span: 12 }, label: { en: `The ${type}`, tr: `${type} sorusu` }, ...extra })
      const questions = [{ value: 'q1', source: 'color', points: { red: 10 } }, { value: 'q2', source: 'number', multiply: 2 }]
      const low = { value: 'low', label: { en: 'Low', tr: 'Düşük' }, min: 0, max: 9 }
      const high = { value: 'high', label: { en: 'High', tr: 'Yüksek' }, min: 10, max: 30, feedback: { en: 'Well done' } }
      const form = (props: object, extra: object = {}) => ({ ...base,
        settings: { ...base.settings, locales: ['en', 'tr'], antiAbuse: { ...base.settings.antiAbuse, pow: 'off' } },
        submit: { ...base.submit, confirmation: { kind: 'message', title: { en: 'Thanks', tr: 'Teşekkürler' }, body: { en: 'Total {{ total }}', tr: 'Toplam {{ total }}' },
          showPdfDownload: false, showEditLink: false } },
        pages: base.pages.map(page => ({ ...page, children: [color, trust, score, note] })), nodes: {
          [color]: field(color, 'radio', { options }, { key: 'color' }), [trust]: field(trust, 'number', {}),
          [score]: field(score, 'score', { questions, thresholds: [low, high], display: 'receipt', ...props }, { key: 'total', logic: { value: '0' }, ...extra }),
          [note]: field(note, 'text', {}, { key: 'note', logic: { visible: 'total > 20' } }),
        } })

      const storage = { name: 'local', driver: createLocalStorage(root) }
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing authorization')
      const routeOptions = { database, kernel, storage, masterKey, publicUrl: origin }
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        security: { requests: kernel.requests, publicUrl: origin,
          authenticate: createTenantAuthenticator({ database, sessions: createIdentitySessions(database, { masterKey }), resolvePermissions }) },
        routes: [...createFormPublicationRoutes(kernel), createRespondentStartRoute({ database, kernel }),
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
      async function answer(values: object, locale: string) {
        const started = await post('/api/public/v1/sessions', { link: { tenantSlug: 'realtime-test', slug: 'realtime-form' }, locale }, {})
        expect(started.status).toBe(201)
        const { sessionToken, bootstrap: { session } } = startedSchema.parse(await started.json())
        const saved = await post(`/api/public/v1/sessions/${session.id}/submit`, { values, visitedPages: base.pages.map(page => page.id), clientDurationMs: 1 },
          { authorization: `Bearer ${sessionToken}` })
        expect(saved.status).toBe(200)
        return v.object({ confirmation: v.unknown() }).parse(await saved.json()).confirmation
      }

      const problems = async (schema: Readonly<Record<string, unknown>>) => {
        const rejected = await publish(schema)
        expect(rejected.status).toBe(422)
        return v.object({ issues: v.array(v.object({ code: v.string(), path: v.array(v.union([v.string(), v.number()])) })) }).parse(await rejected.json()).issues.filter(issue => issue.path[1] === score)
      }
      const removed = form({ questions: [...questions, { value: 'q3', source: 'deleted_question', points: { a: 1 } }] })
      expect(await problems(removed)).toContainEqual(expect.objectContaining({ path: ['nodes', score, 'props', 'questions', 2, 'source'] }))
      expect(await problems(form({ thresholds: [low, { ...high, min: 9 }] }))).toMatchObject([{ code: 'core-fields.score_range_overlap' }, { code: 'text.missing_translation' }])
      const gap = await publish(form({ thresholds: [low, { ...high, min: 15 }] }))
      expect(gap.status).toBe(201)
      expect(await gap.json()).toMatchObject({ warnings: expect.arrayContaining([
        expect.objectContaining({ code: 'core-fields.score_range_gap' }), expect.objectContaining({ code: 'text.missing_translation', path: ['nodes', score, 'props', 'thresholds', 1, 'feedback', 'tr'] })]) })

      expect((await publish(form({}))).status).toBe(201)
      expect(await answer({ color: 'red', number: 6, total: 9999, note: 'Kept' }, 'tr')).toMatchObject({ title: 'Teşekkürler', body: 'Toplam 22',
        results: [{ label: 'score sorusu', value: '22', title: 'Yüksek', text: 'Well done' }] })
      expect(await answer({ color: 'green', total: 9999, note: 'Dropped' }, 'en')).toMatchObject({ body: 'Total 0',
        results: [{ label: 'The score', value: '0', title: 'Low' }] })
      expect((await publish(form({ display: 'hidden' }))).status).toBe(201)
      expect(await answer({ color: 'red', number: 1 }, 'en')).not.toHaveProperty('results')
      const rows = await pool.query('SELECT values FROM core.submissions WHERE tenant_id = $1 ORDER BY number', [tenantId])
      expect(rows).toEqual([{ values: { color: 'red', number: 6, total: 22, note: 'Kept' } }, { values: { color: 'green', number: null, total: 0 } },
        { values: { color: 'red', number: 1, total: 12 } }])

      const created = await post(`/api/v1/forms/${formId}/exports`, { format: 'csv' })
      expect(created.status).toBe(202)
      const { id } = v.object({ id: v.string() }).parse(await created.json())
      const job = createResponseExportJob({ database, kernel, storage, progress: false, report: () => expect.unreachable('Export cleanup failure') })
      await job.handle({ tenantId, exportId: id }, new AbortController().signal)
      const csv = await (await get(`/api/v1/exports/${id}/content?tenant=${tenantId}`)).text()
      const [header = '', ...lines] = csv.trim().split(/\r?\n/u)
      expect(header).toMatch(/The score.*The score · Result/u)
      expect(lines.map(line => /22.*High|0.*Low|12.*High/u.test(line))).toEqual([true, true, true])
    } finally { await kernel.stop(); await rm(root, { recursive: true, force: true }) }
  })
})
