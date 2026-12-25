import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, ResponseKeyRing, runCoreMigrations, TenantResponseKeyStore } from '@wrongform/kernel'
import {
  createFileAccessRoutes, createHttpApp, createLocalStorage, createProtectedResponseValues, createResponseExportJob, createResponseExportRoutes, createRespondentLocaleRoute,
  createRespondentStartRoute, createRespondentSubmitRoute, createTenantAuthenticator, loadDocumentPrintModel,
} from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://session-info.example.test'
const masterKey = Buffer.alloc(32, 47)
const fields = { id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.35.0', trust: 'core' } as const
const functions = { id: 'core-functions', package: '@wrongform/plugin-core-functions', version: '0.1.0', trust: 'core' } as const
const exportsCore = { id: 'exports-core', package: '@wrongform/plugin-exports-core', version: '0.2.0', trust: 'core' } as const
const directory = fileURLToPath(new URL('../../../deploy', import.meta.url))
const firefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:143.0) Gecko/20100101 Firefox/143.0'
const startedSchema = v.object({ sessionToken: v.string(), bootstrap: v.object({
  session: v.object({ id: v.string(), locale: v.string() }), linkContext: v.unknown() }) })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('fills the language and device answers on the server and keeps the device out of exports', { timeout: 30_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const plugins = [fields, functions, exportsCore]
    const kernel = await createWrongformKernel({
      directory, database, installationPool: pool, plugins,
      corePackages: new Map(plugins.map(plugin => [plugin.id, plugin.package])), hookLogger: { warn() {}, error() {} },
    })
    const root = await mkdtemp(join(tmpdir(), 'wrongform-session-info-test-'))
    try {
      for (const { id } of plugins) {
        expect(kernel.plugins.status(id)?.state).toBe('ready')
        await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,$2,true)', [tenantId, id])
      }
      await pool.query("UPDATE core.roles SET permissions = '{submissions:read,submissions:export}' WHERE id = $1", [roleId])
      const [language, device, note] = [newId('nd'), newId('nd'), newId('nd')]
      const base = emptySchema('en')
      const field = { kind: 'field', typeVersion: 1, layout: { span: 12 } }
      const settings = { ...base.settings, locales: ['en', 'tr'], antiAbuse: { ...base.settings.antiAbuse, pow: 'off' } }
      const plain = { ...base, settings, pages: base.pages.map(page => ({ ...page, children: [language, note] })), nodes: {
        [language]: { ...field, id: language, type: 'core-fields/language', key: 'language', label: { en: 'Form language' },
          props: { display: 'hidden' }, logic: { value: '$form.locale' } },
        [note]: { ...field, id: note, type: 'core-fields/text', key: 'note', label: { en: 'Note' }, props: {}, logic: { visible: 'language == "tr"' } },
      } }
      const full = { ...plain, pages: base.pages.map(page => ({ ...page, children: [language, device, note] })), nodes: { ...plain.nodes,
        [device]: { ...field, id: device, type: 'core-fields/device', key: 'device', label: { en: 'Browser' }, sensitive: true,
          props: { info: 'name', display: 'notice' }, logic: { value: '$link.device.name' } } } }
      async function publish(schema: typeof plain, version: number) {
        const id = newId('fv')
        await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
          VALUES ($1,$2,$3,$4,$5::jsonb,'fixture',$6::jsonb,0,'fixture')`,
        [id, tenantId, formId, version, schema, { [fields.id]: fields.version, [functions.id]: functions.version }])
        const [form] = await pool.query(`UPDATE core.forms SET current_version_id = $3, status = 'published'
          WHERE tenant_id = $1 AND id = $2 RETURNING workspace_id`, [tenantId, formId, id])
        return v.string().parse(form?.workspace_id)
      }
      const storage = { name: 'local', driver: createLocalStorage(root) }
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing authorization')
      const options = { database, kernel, storage, masterKey, publicUrl: origin }
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        security: { requests: kernel.requests, publicUrl: origin,
          authenticate: createTenantAuthenticator({ database, sessions: createIdentitySessions(database, { masterKey }), resolvePermissions }) },
        routes: [createRespondentStartRoute({ database, kernel }), createRespondentLocaleRoute({ database, kernel }),
          createRespondentSubmitRoute({ database, kernel, publicUrl: new URL(origin), masterKey, guard: () => 'allow',
            protection: createProtectedResponseValues(new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }]))),
            rejectedSpam: () => expect.unreachable('Unexpected spam'), failureLogger: { warn() {} } }),
          ...createResponseExportRoutes(options), ...createFileAccessRoutes(options)] })
      const send = (path: string, body: unknown, headers: Record<string, string>, method = 'POST') => app.fetch(new Request(new URL(path, origin), {
        method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }))
      async function start(agent: string) {
        const response = await send('/api/public/v1/sessions', { link: { tenantSlug: 'realtime-test', slug: 'realtime-form' }, locale: 'en',
          prefill: { device: 'Spoofed', language: 'xx' } }, { 'user-agent': agent })
        expect(response.status).toBe(201)
        return startedSchema.parse(await response.json())
      }
      const submit = ({ sessionToken, bootstrap }: Awaited<ReturnType<typeof start>>, values: object) => send(
        `/api/public/v1/sessions/${bootstrap.session.id}/submit`, { values, visitedPages: base.pages.map(page => page.id), clientDurationMs: 1 },
        { authorization: `Bearer ${sessionToken}`, 'user-agent': 'Submitted from elsewhere' })

      await publish(plain, 1)
      const unused = await start(firefox)
      expect(unused.bootstrap.linkContext).toEqual({ prefill: {}, url: {} })

      const workspaceId = await publish(full, 2)
      const started = await start(firefox)
      const known = { browser: 'Firefox', os: 'Linux', type: 'desktop', name: 'Firefox, Linux' }
      expect(started.bootstrap.linkContext).toEqual({ prefill: {}, url: {}, device: known })
      const stored = await pool.query('SELECT link_context, row_to_json(s)::text AS row FROM core.respondent_sessions s WHERE id = $1', [started.bootstrap.session.id])
      expect(stored).toMatchObject([{ link_context: { device: known } }])
      expect(String(stored[0]?.row)).not.toContain('Gecko')

      const changed = await send(`/api/public/v1/sessions/${started.bootstrap.session.id}/locale`, { locale: 'tr' },
        { authorization: `Bearer ${started.sessionToken}` }, 'PATCH')
      expect(changed.status).toBe(200)
      expect(await changed.json()).toMatchObject({ session: { locale: 'tr' }, linkContext: { device: known } })

      const saved = await submit(started, { language: 'en', device: 'Spoofed', note: 'Merhaba' })
      expect(saved.status).toBe(200)
      const { submissionId } = v.object({ submissionId: v.string() }).parse(await saved.json())
      const unknown = await submit(await start('curl/8.5.0'), { language: 'tr', device: 'Spoofed', note: 'Dropped' })
      expect(unknown.status).toBe(200)

      const rows = await pool.query('SELECT values, encrypted_values IS NOT NULL AS sealed FROM core.submissions WHERE tenant_id = $1 ORDER BY number', [tenantId])
      expect(rows).toMatchObject([{ values: { language: 'tr', note: 'Merhaba' }, sealed: true }, { values: { language: 'en' } }])
      expect(JSON.stringify(rows)).not.toMatch(/Spoofed|Firefox|Dropped/u)
      const model = await database.withTenant(tenantId, tx => loadDocumentPrintModel(tx, kernel, { tenantId, workspaceId, submissionId }))
      expect(model.state.nodes.get(language)?.value).toBe('tr')

      const headers = { origin, cookie, 'x-wf-csrf': csrfToken }
      const created = await send(`/api/v1/forms/${formId}/exports`, { format: 'csv' }, headers)
      expect(created.status).toBe(202)
      const { id } = v.object({ id: v.string() }).parse(await created.json())
      const job = createResponseExportJob({ database, kernel, storage, progress: false, report: () => expect.unreachable('Export cleanup failure') })
      await job.handle({ tenantId, exportId: id }, new AbortController().signal)
      const csv = await (await app.fetch(new Request(new URL(`/api/v1/exports/${id}/content?tenant=${tenantId}`, origin), { headers }))).text()
      expect(csv).toContain('Form language')
      expect(csv).not.toMatch(/Browser|Firefox/u)

      await pool.query("UPDATE core.roles SET permissions = '{submissions:read}' WHERE id = $1", [roleId])
      expect((await send(`/api/v1/forms/${formId}/exports`, { format: 'csv' }, headers)).status).toBe(403)
    } finally { await kernel.stop(); await rm(root, { recursive: true, force: true }) }
  })
})
