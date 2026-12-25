import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createFileAccessRoutes, createFormPublicationRoutes, createHttpApp, createLocalStorage, createResponseExportJob, createResponseExportRoutes,
  createRespondentClockRoute, createRespondentStartRoute, createRespondentSubmitRoute, createTenantAuthenticator } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://time-limits.example.test'
const masterKey = Buffer.alloc(32, 50)
const fields = { id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.35.0', trust: 'core' } as const
const exportsCore = { id: 'exports-core', package: '@wrongform/plugin-exports-core', version: '0.2.0', trust: 'core' } as const
const directory = fileURLToPath(new URL('../../../deploy', import.meta.url))
const startedSchema = v.object({ sessionToken: v.string(), bootstrap: v.object({ session: v.object({ id: v.string() }) }) })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('enforces time limits on the server clock across a resumed session and exports question times', { timeout: 30_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const plugins = [fields, exportsCore]
    const kernel = await createWrongformKernel({
      directory, database, installationPool: pool, plugins,
      corePackages: new Map(plugins.map(plugin => [plugin.id, plugin.package])), hookLogger: { warn() {}, error() {} },
    })
    const root = await mkdtemp(join(tmpdir(), 'wrongform-time-limits-test-'))
    try {
      for (const { id } of plugins) await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,$2,true)', [tenantId, id])
      await pool.query("UPDATE core.roles SET permissions = '{forms:publish,submissions:read,submissions:export}' WHERE id = $1", [roleId])
      const [color, note] = [newId('nd'), newId('nd')]
      const base = emptySchema('en')
      const [first, second] = [base.pages[0]?.id ?? expect.unreachable('Expected a page'), newId('pg')]
      const field = (id: string, type: string, key: string, extra: object = {}) =>
        ({ id, kind: 'field', type: `core-fields/${type}`, typeVersion: 1, key, props: {}, layout: { span: 12 }, label: { en: `The ${key}` }, ...extra })
      const form = (timing: object, pageLimit?: number, minFillSeconds = 0) => ({ ...base,
        settings: { ...base.settings, mode: 'wizard', wizard: { progress: 'bar', allowBack: true, validateOnNext: true, summaryPage: false },
          antiAbuse: { pow: 'off', honeypot: false, minFillSeconds }, timing },
        pages: [{ id: first, children: [color], ...(pageLimit && { timeLimitSeconds: pageLimit }) }, { id: second, children: [note] }],
        nodes: { [color]: field(color, 'text', 'color', { logic: { required: true } }), [note]: field(note, 'text', 'note') } })

      const storage = { name: 'local', driver: createLocalStorage(root) }
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing authorization')
      const routeOptions = { database, kernel, storage, masterKey, publicUrl: origin }
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        security: { requests: kernel.requests, publicUrl: origin,
          authenticate: createTenantAuthenticator({ database, sessions: createIdentitySessions(database, { masterKey }), resolvePermissions }) },
        routes: [...createFormPublicationRoutes(kernel), createRespondentStartRoute({ database, kernel }), createRespondentClockRoute({ database, requests: kernel.requests }),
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
      async function open() {
        const started = await post('/api/public/v1/sessions', { link: { tenantSlug: 'realtime-test', slug: 'realtime-form' }, locale: 'en' }, {})
        expect(started.status).toBe(201)
        const { sessionToken, bootstrap: { session } } = startedSchema.parse(await started.json())
        const path = `/api/public/v1/sessions/${session.id}`
        const proof = { authorization: `Bearer ${sessionToken}` }
        return {
          clock: (pageId: string | null) => post(path + '/clock', { pageId }, proof),
          submit: (values: object, extra: object = {}) => post(path + '/submit', { values, visitedPages: [first], clientDurationMs: 1, ...extra }, proof),
          /** Moves the whole session into the past, as if the time had passed. */
          pass: (seconds: number) => pool.query(`UPDATE core.respondent_sessions SET now_anchor = now_anchor - make_interval(secs => $3),
            page_clock = CASE WHEN page_clock ? 'since' THEN jsonb_set(page_clock, '{since}', to_jsonb((page_clock->>'since')::float8 - $3 * 1000)) ELSE page_clock END
            WHERE tenant_id = $1 AND id = $2`, [tenantId, session.id, seconds]),
          stored: async () => (await pool.query('SELECT page_clock FROM core.respondent_sessions WHERE tenant_id = $1 AND id = $2', [tenantId, session.id]))[0]?.page_clock,
        }
      }
      const left = async (response: Response) => {
        expect(response.status).toBe(200)
        return v.object({ formMs: v.number().nullable(), pageMs: v.number().nullable() }).parse(await response.json())
      }
      const problems = async (schema: Readonly<Record<string, unknown>>) => {
        const rejected = await publish(schema)
        expect(rejected.status).toBe(422)
        return v.object({ issues: v.array(v.object({ code: v.string() })) }).parse(await rejected.json()).issues.map(issue => issue.code)
      }
      expect(await problems(form({ limitSeconds: 60 }, undefined, 60))).toEqual(['time.limit_too_short'])
      const single = form({}, 30)
      const ignored = await publish({ ...single, pages: single.pages.slice(0, 1).map(page => ({ ...page, children: [color, note] })), settings: { ...single.settings, mode: 'single' } })
      expect(ignored.status).toBe(201)
      expect(await ignored.json()).toMatchObject({ warnings: [{ code: 'time.page_single' }] })

      expect((await publish(form({ limitSeconds: 100, onTimeout: 'block' }))).status).toBe(201)
      const blocked = await open()
      const fresh = await left(await blocked.clock(first))
      expect(fresh.formMs).toBeGreaterThan(90_000)
      expect(fresh.pageMs).toBeNull()
      expect(await blocked.stored()).toEqual({})
      await blocked.pass(200)
      expect(await left(await blocked.clock(first))).toEqual({ formMs: 0, pageMs: null })
      const refused = await blocked.submit({ color: 'red' })
      expect(refused.status).toBe(409)
      expect(await refused.json()).toMatchObject({ code: 'conflict.time_limit' })

      expect((await publish(form({ limitSeconds: 500, trackQuestions: true }, 60))).status).toBe(201)
      const inTime = await open()
      expect((await inTime.clock('pg_01J00000000000000000000000')).status).toBe(422)
      await inTime.clock(first)
      await inTime.pass(20)
      const later = await left(await inTime.clock(first))
      expect(later.pageMs).toBeLessThanOrEqual(40_000)
      expect(later.pageMs).toBeGreaterThan(30_000)
      await inTime.clock(second)
      await inTime.pass(200)
      const back = await left(await inTime.clock(first))
      expect(back.pageMs).toBeLessThanOrEqual(40_000)
      expect(back.pageMs).toBeGreaterThan(30_000)
      expect((await inTime.submit({ note: 'x' })).status).toBe(422)
      expect((await inTime.submit({ color: 'red' }, { questionMs: { [color]: 1_250 } })).status).toBe(200)
      const latePage = await open()
      await latePage.clock(first)
      await latePage.pass(80)
      expect((await latePage.submit({ color: 'blue' }, { questionMs: { [color]: 9_000_000 } })).status).toBe(200)

      expect((await publish(form({ limitSeconds: 60, onTimeout: 'flag' }))).status).toBe(201)
      const flagged = await open()
      await flagged.pass(80)
      expect((await flagged.submit({ color: 'green' }, { questionMs: { [color]: 5 } })).status).toBe(200)
      expect((await publish(form({}))).status).toBe(201)
      expect((await (await open()).submit({ color: 'none' }, { questionMs: { [color]: 5 } })).status).toBe(200)
      const rows = await pool.query(`SELECT meta->'timeLimit' AS "limit", meta->'questionMs' AS times FROM core.submissions WHERE tenant_id = $1 ORDER BY number`, [tenantId])
      expect(rows).toEqual([{ limit: 'met', times: { [color]: 1_250 } }, { limit: 'exceeded', times: { [color]: expect.any(Number) } },
        { limit: 'exceeded', times: null }, { limit: null, times: null }])

      const untimed = await post(`/api/v1/forms/${formId}/exports`, { format: 'csv' })
      expect(untimed.status).toBe(202)
      const plain = v.object({ id: v.string() }).parse(await untimed.json())
      const plainJob = createResponseExportJob({ database, kernel, storage, progress: false, report: () => expect.unreachable('Export cleanup failure') })
      await plainJob.handle({ tenantId, exportId: plain.id }, new AbortController().signal)
      expect(await (await get(`/api/v1/exports/${plain.id}/content?tenant=${tenantId}`)).text()).not.toContain('Time')

      expect((await publish(form({ trackQuestions: true }))).status).toBe(201)
      const created = await post(`/api/v1/forms/${formId}/exports`, { format: 'csv', columns: ['number', 'meta.timeLimit', 'values.color'] })
      expect(created.status).toBe(202)
      const { id } = v.object({ id: v.string() }).parse(await created.json())
      const job = createResponseExportJob({ database, kernel, storage, progress: false, report: () => expect.unreachable('Export cleanup failure') })
      await job.handle({ tenantId, exportId: id }, new AbortController().signal)
      const csv = await (await get(`/api/v1/exports/${id}/content?tenant=${tenantId}`)).text()
      const [header = '', ...lines] = csv.trim().split(/\r?\n/u)
      expect(header).toContain('The color · Time (s)')
      expect(lines).toHaveLength(4)
      expect(lines[0]).toMatch(/1.*met.*red.*1\.3/u)
      expect(lines[2]).toMatch(/3.*exceeded.*green/u)
    } finally { await kernel.stop(); await rm(root, { recursive: true, force: true }) }
  })
})
