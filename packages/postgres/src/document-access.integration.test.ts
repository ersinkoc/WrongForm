import { createHash } from 'node:crypto'
import { copyFile, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect as browserExpect } from '@playwright/test'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createServerContext, createWrongformKernel, emptySchema, EventProcessor, eventEnvelopeSchema, fileRefSchema, HookPipeline, newId, Outbox, parsePluginManifest, PluginEvents, runCoreMigrations, SecretKeyRing, ServiceRegistry } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk, TenantContentRouter } from '@wrongform/kernel'
import { createBuilderAiRoutes, createDocumentDraftPreviewRoute, createDocumentDraftTemplateOptionsRoute, createDocumentReadRoutes, createDocumentRenderJob, createDocumentRenderRoutes, createDocumentTemplateRoutes, createDocumentVerifyRoutes, createFileAccessRoutes, createHttpApp, createLocalStorage, createPublishedTemplatePreviewRoute, createDocumentPdfElementsRoute,
  createDocumentPreviewWorker, createPluginAssets, createTenantAuthenticator, loadBrowserAssets, loadRuntimeSpa, registerDocumentRenderRequests, startDocumentPreviewWorker, startDocumentRenderWorker, startServer } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('verifies a moved PDF against current assigned metadata',
  { timeout: 25_000 }, () => verifyMovedPdf('local renderer'))

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('verifies a moved PDF against current assigned metadata with a separate worker',
  { timeout: 25_000 }, () => verifyMovedPdf('separate worker'))

async function verifyMovedPdf(mode: 'local renderer' | 'separate worker') {
  await withTestDatabase(async ({ pool: source }) => {
    await withTestDatabase(async ({ pool: target }) => {
      const migration = '0179_document_verification_locations.sql'
      const older = await mkdtemp(join(tmpdir(), 'wrongform-before-document-locations-'))
      try {
        const installed = new URL('../../kernel/migrations/', import.meta.url)
        const files = (await readdir(installed)).filter(name => /^\d{4}_.+\.sql$/u.test(name) && name < migration)
        await Promise.all(files.map(name => copyFile(new URL(name, installed), join(older, name))))
        await Promise.all([runCoreMigrations(source, older), runCoreMigrations(target)])
      } finally { await rm(older, { force: true, recursive: true }) }
      const masterKey = Buffer.alloc(32, 63)
      const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(source, masterKey)
      const first = (await source.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId]))[0]
      const workspace = v.string().parse(first?.workspace_id)
      await target.query("INSERT INTO core.plans (id,name,limits) VALUES ('assigned-documents','Assigned documents','{}')")
      await target.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned-documents','Old organization name','assigned-documents','active')", [tenantId])
      await target.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspace, tenantId])
      await target.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
        VALUES ($1,$2,$3,'assigned-form','Assigned form','draft',$4::jsonb,'fixture')`, [formId, tenantId, workspace, emptySchema('en')])
      await target.query('UPDATE core.forms SET draft_rev = 3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
      const [version, submission, template, document, file] = [newId('fv'), newId('sub'), newId('dt'), newId('doc'), newId('fil')]
      const code = '1ABCDEFGHJ'
      const bytes = Buffer.from('%PDF-1.7\nAssigned organization\n%%EOF\n')
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      const storageKey = `t/${tenantId}/2026/03/${file}`
      const createdAt = '2026-03-20T14:00:00.000Z'
      for (const [pool, number] of [[source, 1], [target, 2]] as const) {
        await pool.transaction(async tx => {
          await tx.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
            VALUES ($1,$2,$3,1,$4,'fixture','{}',0,'fixture')`, [version, tenantId, formId, emptySchema('en')])
          await tx.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta)
            VALUES ($1,$2,$3,$4,$5,'{}','{}')`, [submission, tenantId, formId, version, number])
          await tx.query(`INSERT INTO core.document_templates (id,tenant_id,form_id,name,kind,current_version)
            VALUES ($1,$2,$3,$4,'auto',1)`, [template, tenantId, formId, number === 1 ? 'Retained template' : 'Assigned template'])
          await tx.query('INSERT INTO core.document_template_versions (tenant_id,template_id,version,definition) VALUES ($1,$2,1,\'{}\')',
            [tenantId, template])
          await tx.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id)
            VALUES ($1,$2,'local',$3,'archived.pdf','application/pdf',$4,$5,'clean','document',$6)`, [file, tenantId, storageKey, bytes.length, sha256, document])
          await tx.query(`INSERT INTO core.documents (id,tenant_id,submission_id,template_id,template_version,file_id,sha256,verify_code,created_at)
            VALUES ($1,$2,$3,$4,1,$5,$6,$7,$8)`, [document, tenantId, submission, template, file, sha256, code, createdAt])
        })
      }
      expect(await source.query("SELECT to_regclass('core.document_verification_locations') AS registry")).toEqual([{ registry: null }])
      expect((await runCoreMigrations(source)).applied[0]).toBe(migration)
      expect(await source.query('SELECT verify_code, document_id FROM core.document_verification_locations WHERE tenant_id = $1', [tenantId]))
        .toEqual([{ verify_code: code, document_id: document }])
      const directory = await mkdtemp(join(tmpdir(), 'wrongform-assigned-document-'))
      const kernel = await createWrongformKernel({ directory, database, plugins: [], hookLogger: { warn() {}, error() {} } })
      let stopPreview: (() => Promise<void>) | undefined
      try {
        await source.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
          VALUES ('pdf-chromium','0.1.0','core','{}','installed','fixture-pdf')`)
        await source.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'pdf-chromium',true)", [tenantId])
        const png = 'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC'
        const image = { page: 1, widthPt: 595, heightPt: 842 }
        const checkPlacement = async () => {
          if (mode === 'local renderer') return
          expect(await source.query('SELECT id FROM core.document_preview_jobs WHERE tenant_id = $1', [tenantId])).toEqual([])
          expect(await target.query('SELECT status FROM core.document_preview_jobs WHERE tenant_id = $1', [tenantId]))
            .toEqual([{ status: 'running' }])
          expect(kernel.requests.require()).toMatchObject({ tenantId, actor: { kind: 'system' } })
        }
        const rasterize = vi.fn(async () => {
          await checkPlacement()
          return [{ ...image, png: Buffer.from(png, 'base64') }]
        })
        const render = vi.fn<(input: unknown) => Promise<Uint8Array>>(async () => { await checkPlacement(); return bytes })
        const renderer = { name: 'chromium', configSchema: v.strictObject({}), render, rasterize }
        if (mode === 'local renderer') kernel.registries.pdfRenderers.registerForReload('pdf-chromium', renderer)
        kernel.registries.pdfElements.registerForReload('pdf-chromium', { name: 'note', label: { en: 'Note' }, icon: 'file', defaultProps: {},
          propsSchema: v.strictObject({}), render: () => '<p>Note</p>' })
        const targetDatabase = identityDatabase(target, ['jobs'])
        const content: Pick<TenantContentRouter, 'read' | 'write'> = {
          read: (id, _, run) => targetDatabase.withTenant(id, run, { snapshot: true }),
          write: (id, _, run) => targetDatabase.withTenant(id, run),
        }
        const storage = { name: 'local', driver: createLocalStorage(directory) }
        const report = vi.fn()
        const keys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
        const previewBridge = mode === 'separate worker' ? { database, keys, content, report } : undefined
        if (previewBridge) {
          const reference = 'preview-target'
          await source.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, 'dedicated:' + reference])
          stopPreview = startDocumentPreviewWorker(targetDatabase, createDocumentPreviewWorker({ database: targetDatabase,
            keys, requests: kernel.requests, assignment: { primary: database, tenantId, reference },
            resolve: async () => ({ ...renderer, fullName: 'pdf-chromium/chromium', pluginId: 'pdf-chromium' }),
          }), report, tenantId)
        }
        await storage.driver.put(storageKey, new Response(bytes).body ?? expect.unreachable(), { size: bytes.length, mime: 'application/pdf' })
        const publicUrl = 'https://forms.example.test'
        const sessions = createIdentitySessions(database, { masterKey })
        const authorization = kernel.authorization ?? expect.unreachable()
        const options = { kernel: { ...kernel, isCurrentPlugin: (plugin: string, candidate: string | null) =>
          (plugin === 'pdf-chromium' && candidate === 'fixture-pdf') || (plugin === 'pdf-designer' && candidate === 'fixture-layout') }, storage, masterKey, publicUrl, content,
          ...(previewBridge && { pdfWorkerRendering: true, previewBridge }) }
        const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, publicUrl, authenticate: createTenantAuthenticator({ database, sessions,
            resolvePermissions: authorization.resolvePermissions }) },
          rateLimiter: createRateLimiter(database, { secret: masterKey }),
          routes: [...createDocumentReadRoutes(options), createDocumentDraftTemplateOptionsRoute(options.kernel, content),
            createDocumentDraftPreviewRoute(options.kernel, storage, content, previewBridge), createDocumentPdfElementsRoute(options.kernel, content),
            createPublishedTemplatePreviewRoute(options.kernel, storage, content, previewBridge),
            ...createDocumentVerifyRoutes(database, undefined, content)] })
        const request = (path: string, init?: RequestInit) => app.fetch(new Request(new URL(path, publicUrl), init))
        const getPrivate = (path: string) => request(path, { headers: { cookie } })
        const resource = `/api/v1/documents/${document}`
        const collection = `/api/v1/submissions/${submission}/documents`
        const publicPath = `/api/public/v1/verify/${code}`
        const grantRole = (permissions: string[]) => source.query('UPDATE core.roles SET permissions = $3::text[] WHERE tenant_id = $1 AND id = $2',
          [tenantId, roleId, permissions])
        const assignedOnly = newId('doc')
        const assignedFile = newId('fil')
        const reserved = '2ABCDEFGHJ'
        await source.query(`INSERT INTO core.document_verification_locations (tenant_id, document_id, verify_code) VALUES ($1,$2,$3)`,
          [tenantId, assignedOnly, reserved])
        const assignedPath = `/api/public/v1/verify/${reserved}`
        expect((await request(assignedPath)).status).toBe(404)
        await target.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id)
          VALUES ($1,$2,'local',$3,'assigned.pdf','application/pdf',$4,$5,'clean','document',$6)`,
        [assignedFile, tenantId, `t/${tenantId}/2026/03/${assignedFile}`, bytes.length, sha256, assignedOnly])
        await target.query(`INSERT INTO core.documents (id,tenant_id,submission_id,template_id,template_version,file_id,sha256,verify_code,created_at,signed)
          VALUES ($1,$2,$3,$4,1,$5,$6,$7,$8,$9)`, [assignedOnly, tenantId, submission, template, assignedFile, sha256, reserved, createdAt,
          { recordedAt: createdAt }])
        expect(await source.query('SELECT id FROM core.documents WHERE tenant_id = $1 AND id = $2', [tenantId, assignedOnly])).toEqual([])
        expect(await (await request(assignedPath)).json()).toMatchObject({ status: 'valid', submissionNumber: 2, sha256, signatureRecordedAt: createdAt })
        expect(await database.withTenant(newId('tnt'), tx => tx.query(
          'SELECT document_id FROM core.document_verification_locations WHERE verify_code = $1', [reserved]))).toEqual([])
        await expect(source.query(`INSERT INTO core.document_verification_locations (tenant_id, document_id, verify_code) VALUES ($1,$2,$3)`,
          [tenantId, newId('doc'), reserved])).rejects.toMatchObject({ code: '23505' })
        const chooser = `/api/v1/forms/${formId}/draft/print-templates`
        const read = ['forms:read', 'submissions:read', 'documents:read', 'documents:generate']
        await grantRole(read)
        expect(await (await request(publicPath)).json()).toEqual({ tenantName: 'Realtime', formTitle: 'Assigned form', submissionNumber: 2,
          sha256, createdAt, status: 'valid' })
        const proof = () => request(`/api/v1/forms/${formId}/draft/print-preview`, { method: 'POST', body: JSON.stringify({ rev: 3 }),
          headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' } })
        const draftProof = await proof()
        expect(draftProof.status).toBe(200)
        expect(await draftProof.json()).toMatchObject({ rev: 3, pages: [{ ...image, png }] })
        const rendered = v.object({ html: v.string(), headerHtml: v.string() }).parse(render.mock.lastCall?.[0])
        expect(rendered.html).toContain('Assigned form')
        expect(rendered.html).toContain('Realtime')
        rasterize.mockClear()
        const elements = `/api/v1/forms/${formId}/draft/pdf-elements`
        expect((await getPrivate(elements)).status).toBe(403)
        expect(await (await getPrivate(chooser)).json()).toEqual({ items: [{ id: template, name: 'Assigned template' }], nextCursor: null })
        expect(await (await getPrivate(collection)).json()).toMatchObject({ generationAvailable: true, revocationAvailable: false,
          items: expect.arrayContaining([{ id: document, templateName: 'Assigned template', downloadable: true, submissionId: submission,
            templateVersion: 1, createdAt, revokedAt: null }]) })
        expect(await (await getPrivate(resource)).json()).toMatchObject({ id: document, templateName: 'Assigned template' })
        const designed = newId('dt')
        await source.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
          VALUES ('pdf-designer','0.1.0','core','{}','installed','fixture-layout')`)
        await source.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'pdf-designer',true)", [tenantId])
        kernel.registries.pdfLayouts.registerForReload('pdf-designer', { name: 'designed', definitionSchema: v.strictObject({}),
          plan: () => ({ publishedFileIds: [], tenantLogo: false, verification: false }),
          render: (_, model) => ({ html: `<p>${model.tenant.name} | ${model.form.title} | ${model.submission.number}</p>`,
            paper: 'A4', orientation: 'portrait', marginsMm: { top: 10, bottom: 10, left: 10, right: 10 }, assets: {} }) })
        await target.transaction(async tx => {
          await tx.query(`INSERT INTO core.document_templates (id,tenant_id,form_id,name,kind,current_version)
            VALUES ($1,$2,$3,'Assigned layout','designed',1)`, [designed, tenantId, formId])
          await tx.query("INSERT INTO core.document_template_versions (tenant_id,template_id,version,definition) VALUES ($1,$2,1,'{}')",
            [tenantId, designed])
        })
        const postedProof = await request(`/api/v1/document-templates/${designed}/preview`, { method: 'POST', body: JSON.stringify({ submissionId: submission }),
          headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' } })
        expect(postedProof.status).toBe(403)
        await grantRole([...read, 'documents:manage'])
        const savedProof = await request(`/api/v1/document-templates/${designed}/preview`, { method: 'POST', body: JSON.stringify({ submissionId: submission }),
          headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' } })
        expect(savedProof.status).toBe(200)
        expect(Buffer.from(await savedProof.arrayBuffer())).toEqual(bytes)
        expect(render.mock.lastCall?.[0]).toMatchObject({ html: '<p>Realtime | Assigned form | 2</p>' })
        await grantRole(read)
        const previewed = await getPrivate(resource + '/preview')
        expect(previewed.status).toBe(200)
        expect(await previewed.json()).toEqual({ pages: [{ ...image, png }] })
        const archivedPdf = previewBridge ? bytes : new Uint8Array(bytes)
        expect(rasterize).toHaveBeenCalledExactlyOnceWith(archivedPdf, { dpi: 96 }, {}, expect.any(AbortSignal))
        const { url } = v.object({ url: v.string() }).parse(await (await getPrivate(resource + '/url')).json())
        expect((await request(url)).status).toBe(401)
        const download = await getPrivate(url)
        expect(download.status).toBe(200)
        expect(Buffer.from(await download.arrayBuffer())).toEqual(bytes)
        const contentPath = resource + '/content?tenant=' + tenantId
        const head = await request(contentPath, { method: 'HEAD', headers: { cookie } })
        expect(head.status).toBe(200)
        expect(head.headers.get('content-length')).toBe(String(bytes.length))
        expect(head.body).toBeNull()
        const contentRange = await request(contentPath, { headers: { cookie, range: 'bytes=0-4' } })
        expect(contentRange.status).toBe(206)
        expect(await contentRange.text()).toBe('%PDF-')
        await grantRole(['submissions:read'])
        expect((await getPrivate(url)).status).toBe(403)
        expect((await getPrivate(contentPath)).status).toBe(403)
        await grantRole(read)
        await source.query('UPDATE core.workspaces SET archived_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, workspace])
        expect((await getPrivate(collection)).status).toBe(404)
        expect((await getPrivate(chooser)).status).toBe(404)
        expect((await proof()).status).toBe(404)
        expect((await getPrivate(url)).status).toBe(404)
        await source.query('UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1 AND id = $2', [tenantId, workspace])
        const revoke = (reason: string) => request(resource + '/revoke', { method: 'POST', body: JSON.stringify({ reason }),
          headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' } })
        expect((await revoke('incorrect')).status).toBe(403)
        await grantRole([...read, 'documents:manage'])
        expect(await (await getPrivate(elements)).json()).toMatchObject({ items: [{ name: 'pdf-chromium/note' }] })
        const revoked = await revoke('incorrect')
        expect(revoked.status).toBe(200)
        const receipt = v.object({ id: v.string(), revokedAt: v.iso.datetime() }).parse(await revoked.json())
        expect(receipt.id).toBe(document)
        expect(await (await revoke('other')).json()).toEqual(receipt)
        expect((await getPrivate(url)).status).toBe(404)
        expect((await request(contentPath, { method: 'HEAD', headers: { cookie } })).status).toBe(404)
        expect((await getPrivate(resource + '/preview')).status).toBe(404)
        expect(await (await request(publicPath)).json()).toMatchObject({ status: 'revoked' })
        const checked = await request(publicPath + '/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sha256 }) })
        expect(await checked.json()).toEqual({ matches: true, status: 'revoked' })
        const events = await target.query("SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'document.revoked'", [tenantId])
        expect(events).toHaveLength(1)
        const event = eventEnvelopeSchema.parse(events[0]?.payload)
        const targetEvents = new PluginEvents(kernel.requests, targetDatabase)
        const outbox = targetEvents.outbox ?? expect.unreachable()
        targetEvents.captureAudit({ id: 'audit-fixture', trust: 'core' })
        const audit = new EventProcessor(outbox, targetEvents.consumers, undefined, database)
        const consumer = 'audit-fixture.audit-core-events'
        expect(await audit.consume(consumer, event)).toBe('consumed')
        const readAudit = () => source.query(
          "SELECT data, source_event_id FROM core.audit_log WHERE tenant_id = $1 AND action = 'document.revoked' ORDER BY seq", [tenantId])
        expect(await readAudit()).toEqual([{ data: { reason: 'incorrect' }, source_event_id: event.id }])
        const recovered = await outbox.transaction({ tenantId, actor: { kind: 'system' }, now: new Date(), requestId: 'audit-recovery' },
          tx => tx.emit('document.revoked', { reason: 'duplicate' }, { subject: { type: 'document', id: newId('doc') } }))
        expect(await audit.consume(consumer, recovered)).toBe('consumed')
        expect(await readAudit()).toEqual([
          { data: { reason: 'incorrect' }, source_event_id: event.id }, { data: { reason: 'duplicate' }, source_event_id: recovered.id },
        ])
        expect(await target.query('SELECT id FROM core.audit_log WHERE tenant_id = $1', [tenantId])).toEqual([])
        await target.query('UPDATE core.submissions SET anonymized_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, submission])
        expect((await request(publicPath)).status).toBe(404)
        expect((await getPrivate(resource)).status).toBe(404)
        expect(await target.query('SELECT id FROM core.document_preview_jobs WHERE tenant_id = $1', [tenantId])).toEqual([])
        expect(report).not.toHaveBeenCalled()
        expect(await source.query('SELECT revoked_at FROM core.documents WHERE tenant_id = $1 AND id = $2', [tenantId, document])).toEqual([{ revoked_at: null }])
      } finally {
        await stopPreview?.()
        await kernel.stop()
        await rm(directory, { force: true, recursive: true })
      }
    })
  })
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('publishes and archives templates on the assigned database', { timeout: 25_000 }, async () => {
  await withTestDatabase(async ({ pool: source }) => {
    await withTestDatabase(async ({ pool: target }) => {
      await Promise.all([runCoreMigrations(source), runCoreMigrations(target)])
      const masterKey = Buffer.alloc(32, 63)
      const { database, tenantId, roleId, formId, cookie, csrfToken } = await seedRealtimeForm(source, masterKey)
      const row = (await source.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId]))[0]
      const workspaceId = v.string().parse(row?.workspace_id)
      await target.query("INSERT INTO core.plans (id,name,limits) VALUES ('assigned','Assigned','{}')")
      await target.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','assigned','active')", [tenantId])
      await target.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspaceId, tenantId])
      await target.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
        VALUES ($1,$2,$3,'assigned-form','Assigned form','draft',$4,'fixture')`, [formId, tenantId, workspaceId, emptySchema('en')])
      const retained = newId('dt')
      await source.transaction(async tx => {
        await tx.query(`INSERT INTO core.document_templates (id,tenant_id,form_id,name,kind,current_version)
          VALUES ($1,$2,$3,'Retained layout','designed',1)`, [retained, tenantId, formId])
        await tx.query("INSERT INTO core.document_template_versions (tenant_id,template_id,version,definition) VALUES ($1,$2,1,'{}')",
          [tenantId, retained])
      })
      const directory = await mkdtemp(join(tmpdir(), 'wrongform-assigned-template-'))
      const kernel = await createWrongformKernel({ directory, database, plugins: [], hookLogger: { warn() {}, error() {} } })
      try {
        await source.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
          VALUES ('pdf-designer','0.1.0','core','{}','installed','fixture-layout')`)
        await source.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'pdf-designer',true)", [tenantId])
        kernel.registries.pdfLayouts.registerForReload('pdf-designer', { name: 'designed', definitionSchema: v.strictObject({ text: v.string() }),
          plan: () => ({ publishedFileIds: [], tenantLogo: false, verification: false }),
          render: () => ({ html: '<p>Fixture</p>', paper: 'A4', orientation: 'portrait',
            marginsMm: { top: 10, bottom: 10, left: 10, right: 10 }, assets: {} }) })
        const targetDatabase = identityDatabase(target)
        const content: Pick<TenantContentRouter, 'read' | 'write'> = {
          read: (id, _, run) => targetDatabase.withTenant(id, run, { snapshot: true }),
          write: (id, _, run) => targetDatabase.withTenant(id, run),
        }
        const publicUrl = 'https://forms.example.test'
        const sessions = createIdentitySessions(database, { masterKey })
        const authorization = kernel.authorization ?? expect.unreachable()
        const routeKernel = { ...kernel, isCurrentPlugin: (plugin: string, candidate: string | null) =>
          plugin === 'pdf-designer' && candidate === 'fixture-layout' }
        const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, publicUrl, authenticate: createTenantAuthenticator({ database, sessions,
            resolvePermissions: authorization.resolvePermissions }) },
          routes: createDocumentTemplateRoutes(routeKernel, undefined, content) })
        const path = '/api/v1/document-templates'
        const request = (path: string, method = 'GET', body?: object, headers?: Record<string, string>) =>
          app.fetch(new Request(new URL(path, publicUrl), { method, headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken,
            ...(body && { 'content-type': 'application/json' }), ...headers }, ...(body && { body: JSON.stringify(body) }) }))
        expect((await request(path)).status).toBe(403)
        await source.query("UPDATE core.roles SET permissions = array_append(permissions, 'documents:manage') WHERE id = $1", [roleId])
        expect(await (await request(path)).json()).toEqual({ items: [], nextCursor: null })
        expect((await request(path + '/' + retained)).status).toBe(404)
        const definition = { text: 'Assigned layout' }
        const create = () => request(path, 'POST', { name: 'Assigned layout', formId, definition }, { 'Idempotency-Key': 'assigned-template' })
        const first = await create()
        expect(first.status).toBe(201)
        const created = v.object({ id: v.string(), version: v.number() }).parse(await first.json())
        expect(await (await create()).json()).toMatchObject(created)
        const detail = path + '/' + created.id
        const update = await request(detail, 'PATCH', { name: 'Second version', definition },
          { 'If-Match': first.headers.get('etag') ?? expect.unreachable() })
        expect(update.status).toBe(200)
        expect(await update.json()).toMatchObject({ version: 2 })
        expect((await request(detail, 'DELETE', undefined, { 'If-Match': first.headers.get('etag') ?? expect.unreachable() })).status).toBe(409)
        const archive = await request(detail, 'DELETE', undefined, { 'If-Match': update.headers.get('etag') ?? expect.unreachable() })
        expect(archive.status).toBe(204)
        expect(await (await request(path + '?status=archived')).json()).toMatchObject({ items: [{ id: created.id }], nextCursor: null })
        const restore = await request(detail + '/restore', 'POST', undefined, { 'If-Match': archive.headers.get('etag') ?? expect.unreachable() })
        expect(restore.status).toBe(200)
        expect(await target.query('SELECT version FROM core.document_template_versions WHERE tenant_id = $1 AND template_id = $2 ORDER BY version',
          [tenantId, created.id])).toEqual([{ version: 1 }, { version: 2 }])
        expect(await source.query('SELECT id FROM core.document_templates WHERE tenant_id = $1', [tenantId])).toEqual([{ id: retained }])
        await source.query('UPDATE core.workspaces SET archived_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, workspaceId])
        expect(await (await request(path)).json()).toEqual({ items: [], nextCursor: null })
        expect((await request(detail)).status).toBe(404)
      } finally { await kernel.stop(); await rm(directory, { recursive: true, force: true }) }
    })
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('queues assigned PDFs from a split API and keeps the code on a worker retry', { timeout: 25_000 }, async () => {
  await withTestDatabase(async ({ pool: source }) => {
    await withTestDatabase(async ({ pool: target, url }) => {
      await Promise.all([runCoreMigrations(source), runCoreMigrations(target)])
      const masterKey = Buffer.alloc(32, 63)
      const { database: primary, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(source, masterKey)
      const workspace = (await source.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId]))[0]
      const workspaceId = v.string().parse(workspace?.workspace_id)
      const reference = 'render-fixture'
      const place = (value: string) => source.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, value])
      await place('dedicated:' + reference)
      await source.query("UPDATE core.roles SET permissions = ARRAY['submissions:read','documents:read','documents:generate'] WHERE id = $1", [roleId])
      await source.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
        VALUES ('pdf-chromium','0.1.0','core','{}','installed','fixture-pdf')`)
      await source.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'pdf-chromium',true)", [tenantId])
      await source.query("INSERT INTO core.installation_settings (public_url) VALUES ('https://published.example.test')")
      await target.query("INSERT INTO core.plans (id,name,limits) VALUES ('assigned','Assigned','{}')")
      await target.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Retained tenant branding','assigned','active')", [tenantId])
      await target.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspaceId, tenantId])
      const blank = emptySchema('en')
      const schema = { ...blank, print: { ...blank.print, showQr: true } }
      const versionId = newId('fv')
      const submissionId = newId('sub')
      const templateId = newId('dt')
      await target.transaction(async tx => {
        await tx.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
          VALUES ($1,$2,$3,'assigned-form','Assigned form','draft',$4,'fixture')`, [formId, tenantId, workspaceId, schema])
        await tx.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
          VALUES ($1,$2,$3,1,$4,'fixture','{}',0,'fixture')`, [versionId, tenantId, formId, schema])
        await tx.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta)
          VALUES ($1,$2,$3,$4,19,'{}','{}')`, [submissionId, tenantId, formId, versionId])
        await tx.query(`INSERT INTO core.document_templates (id,tenant_id,form_id,name,kind,current_version)
          VALUES ($1,$2,$3,'Assigned template','auto',1)`, [templateId, tenantId, formId])
        await tx.query("INSERT INTO core.document_template_versions (tenant_id,template_id,version,definition) VALUES ($1,$2,1,'{}')",
          [tenantId, templateId])

      })
      const directory = await mkdtemp(join(tmpdir(), 'wrongform-assigned-render-'))
      const kernel = await createWrongformKernel({ directory, database: primary, plugins: [], hookLogger: { warn() {}, error() {} } })
      const queue = new PostgresJobQueue(url, () => {})
      let stop: (() => Promise<void>) | undefined
      let stopApiKernel: (() => Promise<void>) | undefined
      try {
        const database = identityDatabase(target)
        const storage = { name: 'local', driver: createLocalStorage(directory) }
        const bytes = Buffer.from('%PDF-1.7\nAssigned render fixture\n%%EOF\n')
        const render = vi.fn<(input: unknown) => Promise<Uint8Array>>(async () => bytes)
        kernel.registries.pdfRenderers.registerForReload('pdf-chromium', { name: 'chromium', configSchema: v.strictObject({}), render })
        const apiKernel = await createWrongformKernel({ directory, database: primary, plugins: [], hookLogger: { warn() {}, error() {} } })
        stopApiKernel = () => apiKernel.stop()
        const isCurrentPlugin = (plugin: string, candidate: string | null) => plugin === 'pdf-chromium' && candidate === 'fixture-pdf'
        const routeKernel = { ...apiKernel, isCurrentPlugin }
        expect(routeKernel.registries.pdfRenderers.get('pdf-chromium/chromium')).toBeUndefined()
        const publicUrl = 'https://fallback.example.test'
        const content: Pick<TenantContentRouter, 'read' | 'write'> = {
          read: (id, _, run) => database.withTenant(id, run, { snapshot: true }),
          write: (id, _, run) => database.withTenant(id, run),
        }
        const generation = { kernel: routeKernel, storageAvailable: true, content, pdfWorkerRendering: true }
        const sessions = createIdentitySessions(primary, { masterKey })
        const authorization = kernel.authorization ?? expect.unreachable()
        const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: apiKernel.requests, publicUrl, authenticate: createTenantAuthenticator({ database: primary, sessions,
            resolvePermissions: authorization.resolvePermissions }) },
          rateLimiter: createRateLimiter(primary, { secret: masterKey }),
          routes: [...createDocumentReadRoutes({ ...generation, storage, masterKey, publicUrl }), ...createDocumentRenderRoutes(generation),
            ...createDocumentVerifyRoutes(primary, undefined, content)] })
        const collection = `/api/v1/submissions/${submissionId}/documents`
        const get = (path: string) => app.fetch(new Request(publicUrl + path, { headers: { cookie } }))
        const post = (path: string, key: string, body: object) => app.fetch(new Request(publicUrl + path, { method: 'POST',
          headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken, 'content-type': 'application/json', 'idempotency-key': key },
          body: JSON.stringify(body) }))
        const accepted = await post(collection, 'assigned-first-document', { templateId })
        expect(accepted.status).toBe(202)
        const job = v.object({ id: v.string(), status: v.literal('queued') }).parse(await accepted.json())
        const documentId = job.id
        const statusPath = accepted.headers.get('location') ?? expect.unreachable()
        expect(await (await get(statusPath)).json()).toEqual(job)
        expect(await (await post(collection, 'assigned-first-document', { templateId })).json()).toEqual(job)
        expect(await (await get(collection)).json()).toMatchObject({ generationAvailable: true })
        await source.query("UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = 'pdf-chromium'", [tenantId])
        expect(await (await get(collection)).json()).toMatchObject({ generationAvailable: false })
        expect((await post(collection, 'assigned-disabled-provider', { templateId })).status).toBe(503)
        await source.query("UPDATE core.tenant_plugins SET enabled = true WHERE tenant_id = $1 AND plugin_id = 'pdf-chromium'", [tenantId])
        const worker = createDocumentRenderJob({ database, kernel: { ...kernel, isCurrentPlugin }, storage, publicUrl, assignment: { primary, tenantId, reference } })
        const work = { tenantId, documentId }
        const signal = new AbortController().signal
        const status = () => target.query('SELECT status FROM core.document_render_jobs WHERE tenant_id = $1 AND id = $2', [tenantId, documentId])
        await place('shared')
        await worker.handle(work, signal)
        await worker.markExhausted(work)
        expect(await status()).toEqual([{ status: 'queued' }])
        expect(render).not.toHaveBeenCalled()
        await place('dedicated:' + reference)
        render.mockImplementationOnce(async () => { await place('shared'); return bytes })
        await worker.handle(work, signal)
        expect(await status()).toEqual([{ status: 'queued' }])
        expect(render).toHaveBeenCalledOnce()
        expect(await target.query('SELECT id FROM core.documents WHERE tenant_id = $1', [tenantId])).toEqual([])
        const reservation = await source.query(`SELECT verify_code FROM core.document_verification_locations
          WHERE tenant_id = $1 AND document_id = $2`, [tenantId, documentId])
        const verifyCode = v.string().parse(reservation[0]?.verify_code)
        const privateBody = v.object({ html: v.string(), footerHtml: v.string() }).parse(render.mock.lastCall?.[0])
        expect(privateBody.html).toContain('Assigned form')
        expect(privateBody.html).toContain('Realtime')
        await place('dedicated:' + reference)
        const outbox = new Outbox(database, kernel.events.catalog)
        const pending = await target.query(`SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'core.document_render_requested'
          AND payload#>>'{subject,id}' = $2`, [tenantId, documentId])
        expect(pending).toHaveLength(1)
        const event = eventEnvelopeSchema.parse(pending[0]?.payload)
        await queue.start()
        stop = await startDocumentRenderWorker(queue, worker, () => expect.unreachable('Assigned document job failed'))
        const delivery = registerDocumentRenderRequests(kernel.events.consumers, { send: () => expect.unreachable('Expected the assigned queue') })
        const processor = new EventProcessor(outbox, kernel.events.consumers, undefined, primary, queue)
        expect(await processor.consume(delivery.id, event)).toBe('consumed')
        await expect.poll(status, { timeout: 7_000 }).toEqual([{ status: 'ready' }])
        expect(render.mock.lastCall?.[0]).toMatchObject({ footerHtml: privateBody.footerHtml })
        expect(await source.query('SELECT id FROM core.documents WHERE tenant_id = $1', [tenantId])).toEqual([])
        expect(await target.query('SELECT verify_code FROM core.documents WHERE tenant_id = $1 AND id = $2', [tenantId, documentId]))
          .toEqual([{ verify_code: verifyCode }])
        expect(await target.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'document.generated'", [tenantId])).toHaveLength(1)
        expect(await (await get(statusPath)).json()).toEqual({ id: documentId, status: 'ready' })
        expect(await (await get('/api/public/v1/verify/' + verifyCode)).json()).toMatchObject({ status: 'valid', submissionNumber: 19 })
        await source.query("UPDATE core.tenants SET settings = settings || jsonb_build_object('pdfa', true) WHERE id = $1", [tenantId])
        const regenerated = await post(`/api/v1/documents/${documentId}/regenerate`, 'assigned-regenerate', {})
        expect(regenerated.status).toBe(202)
        const retry = v.object({ id: v.string() }).parse(await regenerated.json())
        expect(await target.query('SELECT template_id, template_version, pdfa FROM core.document_render_jobs WHERE tenant_id = $1 AND id = $2',
          [tenantId, retry.id])).toEqual([{ template_id: templateId, template_version: 1, pdfa: true }])
        expect(await source.query('SELECT id FROM core.document_render_jobs WHERE tenant_id = $1', [tenantId])).toEqual([])

      } finally {
        await stop?.()
        await queue.close()
        await stopApiKernel?.()
        await kernel.stop()
        await rm(directory, { recursive: true, force: true })
      }
    })
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps PDF downloads private and supports public digest verification', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 63)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const versionId = newId('fv')
    const submissionId = newId('sub')
    const templateId = newId('dt')
    const documentId = newId('doc')
    const fileId = newId('fil')
    const bytes = Buffer.from('%PDF-1.7\nSynthetic fixture\n%%EOF\n')
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const storageKey = `t/${tenantId}/2026/03/${fileId}`
    const createdAt = '2026-03-20T14:00:00.000Z'
    const verifyCode = '1ABCDEFGHJ'
    await database.withTenant(tenantId, async tx => {
      await tx.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
        VALUES ($1,$2,$3,1,$4,'fixture','{}',0,'fixture')`, [versionId, tenantId, formId, emptySchema('en')])
      await tx.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta)
        VALUES ($1,$2,$3,$4,1,'{"secret":"private-answer@example.test"}','{"note":"private-metadata"}')`,
      [submissionId, tenantId, formId, versionId])
      await tx.query(`INSERT INTO core.document_templates (id, tenant_id, form_id, name, kind, current_version)
        VALUES ($1,$2,$3,'Automatic','auto',1)`, [templateId, tenantId, formId])
      await tx.query(`INSERT INTO core.document_template_versions (tenant_id, template_id, version, definition)
        VALUES ($1,$2,1,'{}')`, [tenantId, templateId])
      await tx.query(`INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, sha256, status, owner_type, owner_id)
        VALUES ($1,$2,'local',$3,'response-1.pdf','application/pdf',$4,$5,'clean','document',$6)`, [fileId, tenantId, storageKey, bytes.length, sha256, documentId])
      await tx.query(`INSERT INTO core.documents (id, tenant_id, submission_id, template_id, template_version, file_id, sha256, verify_code, created_at)
        VALUES ($1,$2,$3,$4,1,$5,$6,$7,$8)`, [documentId, tenantId, submissionId, templateId, fileId, sha256, verifyCode, createdAt])
    })
    await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
      VALUES ('pdf-chromium','0.1.0','core','{}','installed','fixture-pdf')`)
    await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'pdf-chromium',true)", [tenantId])
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-document-access-'))
    const kernel = await createWrongformKernel({ directory, database, plugins: [], hookLogger: { warn() {}, error() {} } })
    let stop: (() => Promise<void>) | undefined
    try {
      const storage = { name: 'local', driver: createLocalStorage(directory) }
      await storage.driver.put(storageKey, new Response(bytes).body ?? expect.unreachable(), { size: bytes.length, mime: 'application/pdf' })
      const publicUrl = 'https://document-access.example.test'
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64')
      const image = { page: 1, widthPt: 595, heightPt: 842, png }
      const rasterize = vi.fn(async () => [image])
      const render = vi.fn(async () => bytes)
      kernel.registries.pdfRenderers.registerForReload('pdf-chromium', { name: 'chromium', configSchema: v.strictObject({}), render, rasterize })
      const options = { database, kernel: { ...kernel, isCurrentPlugin: (plugin: string, candidate: string | null) =>
        plugin === 'pdf-chromium' && candidate === 'fixture-pdf' }, storage, masterKey, publicUrl }
      const sessions = createIdentitySessions(database, { masterKey })
      const authorization = kernel.authorization ?? expect.unreachable('Missing authorization')
      const shared = await loadBrowserAssets(fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)))
      const assets = createPluginAssets({ kernel, sharedModules: shared.modules, sharedIntegrity: shared.integrity })
      const runtime = await loadRuntimeSpa(fileURLToPath(new URL('../../../apps/runtime/dist/', import.meta.url)), assets)
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, publicUrl, authenticate: createTenantAuthenticator({ database, sessions,
          resolvePermissions: authorization.resolvePermissions }) },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: [shared.route, assets.route, runtime.route, runtime.verificationRoute,
          ...createDocumentReadRoutes(options), ...createFileAccessRoutes(options),
          ...createDocumentVerifyRoutes(database, { storage, masterKey, requests: kernel.requests })] })
      const server = await startServer({ kernel, mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, async closeInfrastructure() {} })
      stop = () => server.stop()
      const origin = 'http://127.0.0.1:' + (server.address?.port ?? expect.unreachable('Missing verification server address'))
      const publicPath = `/api/public/v1/verify/${verifyCode}`
      const publicRequest = (path = publicPath, init?: RequestInit, peerAddress = '192.0.2.1') =>
        app.fetch(new Request(new URL(path, publicUrl), init), peerAddress)
      const checkInput = (body: unknown): RequestInit => ({
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      })
      const publicStatus = await publicRequest()
      const expectedMetadata = { tenantName: 'Realtime', formTitle: 'Realtime form', submissionNumber: 1, createdAt, sha256 }
      expect(publicStatus.status).toBe(200)
      expect(publicStatus.headers.get('cache-control')).toBe('no-store')
      expect(await publicStatus.json()).toEqual({ ...expectedMetadata, status: 'valid' })
      expect(await (await publicRequest(publicPath + '/check', checkInput({ sha256 }))).json()).toEqual({ matches: true, status: 'valid' })
      const otherHash = createHash('sha256').update(bytes).update('modified').digest('hex')
      expect(await (await publicRequest(publicPath + '/check', checkInput({ sha256: otherHash }))).json()).toEqual({ matches: false, status: 'valid' })
      expect((await publicRequest(publicPath + '/check', checkInput({ sha256, pdf: 'unexpected' }))).status).toBe(422)
      expect((await publicRequest(publicPath + '/check', checkInput({ sha256: sha256.toUpperCase() }))).status).toBe(422)
      expect((await publicRequest(publicPath + '/check', { method: 'POST', headers: { 'content-type': 'application/pdf' }, body: bytes })).status).toBe(415)
      expect(await (await publicRequest('/api/public/v1/verify/2ABCDEFGHJ')).json()).toMatchObject({ status: 404, code: 'document.verification.not_found' })
      expect(await (await publicRequest('/api/public/v1/verify/invalid')).json()).toMatchObject({ status: 404, code: 'document.verification.not_found' })
      for (let attempt = 0; attempt < 30; attempt++) {
        const response = await publicRequest('/api/public/v1/verify/invalid', undefined, '192.0.2.2')
        expect(response.status).toBe(404)
        expect(response.headers.get('ratelimit-remaining')).toBe(String(29 - attempt))
      }
      const limited = await publicRequest(publicPath + '/check', checkInput({ sha256 }), '192.0.2.2')
      expect(limited.status).toBe(429)
      expect(limited.headers.get('retry-after')).toBeTruthy()
      expect((await publicRequest(publicPath, undefined, '192.0.2.3')).status).toBe(200)
      const request = (path: string, headers: Record<string, string> = { cookie }) => app.fetch(new Request(new URL(path, publicUrl), { headers }))
      const collection = `/api/v1/submissions/${submissionId}/documents`
      const resource = `/api/v1/documents/${documentId}`
      const revoke = (reason: string) => app.fetch(new Request(new URL(resource + '/revoke', publicUrl), { method: 'POST',
        body: JSON.stringify({ reason }), headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' } }))
      const grantRole = (permissions: string[]) => pool.query('UPDATE core.roles SET permissions = $3::text[] WHERE tenant_id = $1 AND id = $2',
        [tenantId, roleId, permissions])
      await grantRole(['submissions:read'])
      expect((await request(collection)).status).toBe(403)
      const preview = resource + '/preview'
      expect((await request(preview, {})).status).toBe(401)
      expect((await request(preview)).status).toBe(403)
      await grantRole(['submissions:read', 'documents:read'])
      const previewed = await request(preview)
      expect(previewed.status).toBe(200)
      expect(previewed.headers.get('cache-control')).toBe('no-store')
      expect(await previewed.json()).toEqual({ pages: [{ ...image, png: png.toString('base64') }] })
      expect(rasterize).toHaveBeenCalledExactlyOnceWith(new Uint8Array(bytes), { dpi: 96 }, {}, expect.any(AbortSignal))
      expect(render).not.toHaveBeenCalled()
      expect((await request(`/api/v1/documents/${newId('doc')}/preview`)).status).toBe(404)
      const changed = Buffer.from(bytes)
      changed[10] = (changed[10] ?? 0) + 1
      await storage.driver.put(storageKey, new Response(changed).body ?? expect.unreachable(), { size: changed.length, mime: 'application/pdf' })
      expect((await request(preview)).status).toBe(404)
      expect(rasterize).toHaveBeenCalledOnce()
      await storage.driver.put(storageKey, new Response(bytes).body ?? expect.unreachable(), { size: bytes.length, mime: 'application/pdf' })
      rasterize.mockImplementationOnce(async () => {
        await grantRole(['submissions:read'])
        return [image]
      })
      expect((await request(preview)).status).toBe(403)
      await grantRole(['submissions:read', 'documents:read'])
      expect(await pool.query('SELECT id FROM core.documents WHERE tenant_id = $1', [tenantId])).toEqual([{ id: documentId }])
      expect(await pool.query('SELECT id FROM core.document_render_jobs WHERE tenant_id = $1', [tenantId])).toEqual([])
      expect(await (await request(collection)).json()).toMatchObject({ items: [{ id: documentId, templateName: 'Automatic', downloadable: true }], nextCursor: null })
      expect(await (await request(resource)).json()).toMatchObject({ id: documentId, submissionId, templateVersion: 1 })
      const { url } = v.object({ url: v.string() }).parse(await (await request(resource + '/url')).json())
      expect((await request(resource + '/download')).status).toBe(404)
      expect((await request(url, {})).status).toBe(401)
      expect((await request(`/files/${fileId}${new URL(url, publicUrl).search}`, {})).status).toBe(404)
      const download = await request(url)
      expect(download.status).toBe(200)
      expect(download.headers.get('content-type')).toBe('application/pdf')
      expect(Buffer.from(await download.arrayBuffer())).toEqual(bytes)
      const contentPath = resource + '/content'
      expect((await request(contentPath, {})).status).toBe(401)
      const head = await app.fetch(new Request(publicUrl + contentPath, { method: 'HEAD', headers: { cookie } }))
      expect(head.status).toBe(200)
      expect(head.headers.get('content-length')).toBe(String(bytes.length))
      expect(head.body).toBeNull()
      const streamed = await request(contentPath + '?tenant=' + tenantId)
      expect(streamed.status).toBe(200)
      expect(streamed.headers.get('content-disposition')).toContain('attachment;')
      expect(Buffer.from(await streamed.arrayBuffer())).toEqual(bytes)
      expect((await request(contentPath + '?tenant=' + newId('tnt'))).status).toBe(404)
      const range = await request(url, { cookie, range: 'bytes=0-4' })
      expect(range.status).toBe(206)
      expect(await range.text()).toBe('%PDF-')
      expect((await revoke('incorrect')).status).toBe(403)
      await grantRole(['submissions:read'])
      expect((await request(url)).status).toBe(403)
      await grantRole(['submissions:read', 'documents:read', 'documents:manage'])
      expect(await (await request(collection)).json()).toMatchObject({ revocationAvailable: true })
      expect((await revoke('')).status).toBe(422)
      const themeId = newId('thm')
      const logoId = newId('fil')
      const logoKey = `t/${tenantId}/2026/03/${logoId}`
      const logo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64')
      await storage.driver.put(logoKey, new Response(logo).body ?? expect.unreachable(), { size: logo.length, mime: 'image/png' })
      await pool.query("INSERT INTO core.themes (id, tenant_id, name, tokens) VALUES ($1,$2,'Verification theme','{}')", [themeId, tenantId])
      await pool.query(`INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, sha256, status, owner_type, owner_id)
        VALUES ($1,$2,'local',$3,'internal fixture logo.png','image/png',$4,$5,'clean','theme',$6)`,
      [logoId, tenantId, logoKey, logo.length, createHash('sha256').update(logo).digest('hex'), themeId])
      await pool.query('UPDATE core.themes SET logo_file_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, themeId, logoId])
      await pool.query('UPDATE core.forms SET theme_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, themeId])
      const { logoUrl } = v.object({ logoUrl: v.string() }).parse(await (await publicRequest()).json())
      const logoResponse = await publicRequest(logoUrl)
      expect(logoResponse.status).toBe(200)
      expect(logoResponse.headers.get('content-type')).toBe('image/png')
      expect(logoResponse.headers.get('cache-control')).toBe('no-store')
      expect(Buffer.from(await logoResponse.arrayBuffer())).toEqual(logo)
      expect(logoUrl).not.toContain(logoId)
      expect((await publicRequest(publicPath + '/logo')).status).toBe(404)
      const tampered = new URL(logoUrl, publicUrl)
      tampered.searchParams.set('sig', 'A'.repeat(43))
      expect((await publicRequest(tampered.href)).status).toBe(404)
      tampered.searchParams.set('exp', '1')
      expect((await publicRequest(tampered.href)).status).toBe(404)
      const browser = await chromium.launch()
      let receipt: { id: string; revokedAt: string }
      try {
        const page = await browser.newPage({ locale: 'tr-TR', viewport: { width: 390, height: 844 } })
        const loaded = await page.goto(origin + '/v/' + verifyCode)
        expect(loaded?.status()).toBe(200)
        expect(loaded?.headers()['x-robots-tag']).toBe('noindex, nofollow')
        await browserExpect(page.getByRole('heading', { name: 'Belge doğrulama' })).toBeVisible()
        await browserExpect(page.getByText('Geçerli belge', { exact: true })).toBeVisible()
        const logoImage = page.locator('img[src*="/logo?"]')
        await browserExpect(logoImage).toBeVisible()
        await browserExpect.poll(() => logoImage.evaluate(image => 'naturalWidth' in image ? image.naturalWidth : null)).toBe(3)
        await browserExpect(page.getByText(sha256)).toBeVisible()
        await browserExpect(page.locator('body')).not.toContainText('private-answer@example.test')
        const input = page.locator('input[type="file"]')
        const file = (buffer: Buffer) => ({ name: 'fixture.pdf', mimeType: 'application/pdf', buffer })
        await input.setInputFiles(file(bytes))
        await browserExpect(page.getByRole('status')).toHaveText('Bu PDF, özgün belgeyle eşleşiyor.')
        await input.setInputFiles(file(Buffer.concat([bytes, Buffer.from('edited')])))
        await browserExpect(page.getByRole('status')).toHaveText('Bu PDF, özgün belgeyle eşleşmiyor.')
        const revoked = await revoke('incorrect')
        expect(revoked.status).toBe(200)
        receipt = v.object({ id: v.string(), revokedAt: v.iso.datetime() }).parse(await revoked.json())
        await input.setInputFiles(file(bytes))
        await browserExpect(page.getByRole('status')).toHaveText('Bu PDF eşleşiyor ancak belge iptal edilmiş.')
        await browserExpect(page.getByText('İptal edilmiş belge', { exact: true })).toBeVisible()
      } finally { await browser.close() }
      expect(receipt.id).toBe(documentId)
      expect(await (await revoke('other')).json()).toEqual(receipt)
      expect(await pool.query("SELECT data FROM core.audit_log WHERE tenant_id = $1 AND action = 'document.revoked'", [tenantId]))
        .toEqual([{ data: { reason: 'incorrect' } }])
      expect((await request(url)).status).toBe(404)
      expect((await request(contentPath)).status).toBe(404)
      expect((await request(preview)).status).toBe(404)
      expect(await (await request(resource)).json()).toMatchObject({ downloadable: false })
      expect((await publicRequest(logoUrl)).status).toBe(200)
      await pool.query('UPDATE core.themes SET logo_file_id = NULL WHERE tenant_id = $1 AND id = $2', [tenantId, themeId])
      expect((await publicRequest(logoUrl)).status).toBe(404)
      expect(await (await publicRequest()).json()).toEqual({ ...expectedMetadata, status: 'revoked' })
      expect(await (await publicRequest(publicPath + '/check', checkInput({ sha256 }))).json()).toEqual({ matches: true, status: 'revoked' })
      expect(await storage.driver.head(storageKey)).toMatchObject({ size: bytes.length })
      await pool.query("UPDATE core.tenants SET status = 'suspended' WHERE id = $1", [tenantId])
      expect((await publicRequest()).status).toBe(404)
      await pool.query("UPDATE core.tenants SET status = 'active' WHERE id = $1", [tenantId])
      await pool.query('UPDATE core.submissions SET anonymized_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId])
      expect((await request(resource)).status).toBe(404)
      expect((await request(collection)).status).toBe(404)
      expect((await publicRequest()).status).toBe(404)
      expect((await publicRequest(publicPath + '/check', checkInput({ sha256 }))).status).toBe(404)
    } finally { await stop?.(); await kernel.stop(); await rm(directory, { recursive: true, force: true }) }
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('queues the automatic PDF and publishes it only for the requested revision', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 63)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const versionId = newId('fv')
    const submissionId = newId('sub')
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64')
    const webp = Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAkAAAAdQqWZ0sv+BiOh/AAA=', 'base64')
    const attachment = (name: string, mime = 'image/png', size = png.length) => ({ fileId: newId('fil'), name, mime, size })
    const photo = attachment('Görsel.png')
    const secondPhoto = attachment('Atölye.webp', 'image/webp', webp.length)
    const mismatch = attachment('Tür değişmiş.webp', 'image/webp')
    const sensitive = attachment('Gizli imza.png')
    const unrelated = attachment('Başka yanıt.png')
    const pending = attachment('Taranıyor.png')
    const expired = attachment('Süresi doldu.png')
    const text = attachment('Açıklama.txt', 'text/plain')
    const files = [photo, secondPhoto, mismatch, sensitive, unrelated, pending, expired, text]
    const cover = attachment('Kapak.png')
    const nextVersion = attachment('Sonraki yayın.png')
    const otherWorkspace = attachment('Başka çalışma alanı.png')
    const hiddenCover = attachment('Gizli kapak.png')
    const media = [cover, nextVersion, otherWorkspace, hiddenCover]
    const newerVersionId = newId('fv')
    const foreignWorkspaceId = newId('ws')
    const [workspace] = await pool.query('SELECT workspace_id AS id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const workspaceId = v.string().parse(workspace?.id)
    await pool.query(`INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,'Isolated fixture')`, [foreignWorkspaceId, tenantId])
    const bytesFor = (fileId: string) => fileId === secondPhoto.fileId ? webp : png
    const storageKey = (fileId: string) => `t/${tenantId}/2026/03/${fileId}`
    const base = emptySchema('tr')
    const imageBlock = (id: string, fileId: string, alt: string) => ({ id, kind: 'display', type: 'fixture-print/image',
      typeVersion: 1, props: { fileId, alt, align: 'end' }, layout: { span: 12 } })
    const schema = { ...base, pages: [{ id: 'pg_01', children: ['nd_06', 'nd_05', 'nd_01', 'nd_02', 'nd_03', 'nd_04', 'nd_07', 'nd_08', 'nd_09', 'nd_10'] }], nodes: {
      nd_01: { id: 'nd_01', kind: 'field', type: 'fixture-print/details', typeVersion: 1, props: { prefix: 'Başvuru' },
        key: 'details', label: { tr: 'Ayrıntı' }, layout: { span: 12 } },
      nd_02: { id: 'nd_02', kind: 'field', type: 'fixture-print/details', typeVersion: 1, props: { prefix: 'Hassas' },
        key: 'secret', sensitive: true, layout: { span: 12 } },
      nd_03: { id: 'nd_03', kind: 'field', type: 'core-fields/file', typeVersion: 1, props: {},
        key: 'attachments', label: { tr: 'Ekler' }, layout: { span: 12 } },
      nd_04: { id: 'nd_04', kind: 'field', type: 'core-fields/file', typeVersion: 1, props: {},
        key: 'sensitive_attachment', sensitive: true, layout: { span: 12 } },
      nd_05: { id: 'nd_05', kind: 'display', type: 'fixture-print/note', typeVersion: 1, props: { text: 'İnceleme notu' }, layout: { span: 12 } },
      nd_06: imageBlock('nd_06', cover.fileId, 'Kapak & giriş'),
      nd_07: imageBlock('nd_07', nextVersion.fileId, 'Sonraki yayın için alternatif'),
      nd_08: imageBlock('nd_08', otherWorkspace.fileId, 'Çalışma alanı için alternatif'),
      nd_09: { ...imageBlock('nd_09', hiddenCover.fileId, 'Gizli görsel açıklaması'), print: { hidden: true } },
      nd_10: imageBlock('nd_10', photo.fileId, 'Ek için alternatif'),
    } }
    const values = { details: { title: '<Tasarım>', privateMetadata: 'Dahili işaret' }, secret: { title: 'Gizli yanıt' },
      attachments: [photo, secondPhoto, mismatch, unrelated, pending, expired, text, cover], sensitive_attachment: [sensitive] }
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4,'fixture','{"fixture-print":"1.0.0","core-fields":"1.0.0"}',0,'fixture')`, [versionId, tenantId, formId, schema])
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,2,$4,'fixture-next','{}',0,'fixture')`, [newerVersionId, tenantId, formId, base])
    await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta)
      VALUES ($1,$2,$3,$4,1,$5,'{"locale":"tr"}')`, [submissionId, tenantId, formId, versionId, values])
    await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
      VALUES ('pdf-chromium','0.1.0','core','{}','installed','fixture-pdf'), ('fixture-print','1.0.0','core','{}','installed','fixture-fields'),
        ('core-fields','1.0.0','core','{}','installed','fixture-core-fields')`)
    await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'pdf-chromium',true), ($1,'fixture-print',true), ($1,'core-fields',true)", [tenantId])
    for (const file of files) {
      await pool.query(`INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, sha256, status, owner_type, owner_id, expires_at)
        VALUES ($1,$2,'local',$3,$4,$5,$6,$7,$8,'submission',$9,$10)`, [file.fileId, tenantId, storageKey(file.fileId), file.name,
        file === mismatch ? 'image/png' : file.mime, file.size, createHash('sha256').update(bytesFor(file.fileId)).digest('hex'),
        file === pending ? 'quarantined' : 'clean',
        file === unrelated ? newId('sub') : submissionId, file === expired ? new Date(0) : null])
    }
    for (const file of media) {
      await pool.query(`INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, sha256, status, owner_type, owner_id, media_workspace_id)
        VALUES ($1,$2,'local',$3,$4,$5,$6,$7,'clean','form_media',$8,$8)`, [file.fileId, tenantId, storageKey(file.fileId), file.name,
        file.mime, file.size, createHash('sha256').update(png).digest('hex'), file === otherWorkspace ? foreignWorkspaceId : workspaceId])
    }
    for (const file of [...media, photo]) {
      await pool.query(`INSERT INTO core.form_version_media (tenant_id, form_id, version_id, file_id) VALUES ($1,$2,$3,$4)`,
        [tenantId, formId, file === nextVersion ? newerVersionId : versionId, file.fileId])
    }
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-document-job-'))
    const realKernel = await createWrongformKernel({ directory, database, plugins: [], hookLogger: { warn() {}, error() {} } })
    const queue = new PostgresJobQueue(url, () => {})
    let stop: (() => Promise<void>) | undefined
    try {
      const owner = { id: 'fixture-print', trust: 'core' } as const
      const hooks = new HookPipeline(id => new Set(id === tenantId ? [owner.id] : []), { warn() {}, error() {} })
      const candidates = new Map([['pdf-chromium', 'fixture-pdf'], ['fixture-print', 'fixture-fields'], ['core-fields', 'fixture-core-fields']])
      const kernel = { ...realKernel, hooks, isCurrentPlugin: (plugin: string, candidate: string | null) => candidates.get(plugin) === candidate }
      const details = v.object({ title: v.string() })
      const props = v.strictObject({ prefix: v.string() })
      const cells = vi.fn((value: unknown, settings: unknown, locale: string) =>
        [`${props.parse(settings).prefix} (${locale}) ${details.parse(value).title}`, null, false, 0])
      const field = { name: 'details', kind: 'field', version: 1, exprType: 'record',
        propsSchema: props, valueSchema: () => details, export: { cells } }
      kernel.registries.fields.registerForReload('fixture-print', field)
      const pdfElement = { name: 'notice', label: { tr: 'Belge notu' }, icon: 'file', defaultProps: { text: 'Not' },
        propsSchema: v.strictObject({ text: v.string() }), render: () => '<p>Not</p>' }
      kernel.registries.pdfElements.registerForReload('fixture-print', pdfElement)
      kernel.registries.pdfElements.registerForReload('inactive-pdf', { ...pdfElement, name: 'inactive' })
      const noteProps = v.strictObject({ text: v.string() })
      const note = { name: 'note', kind: 'display', version: 1, exprType: 'record', propsSchema: noteProps,
        displayPrint: ({ text }: v.infer<typeof noteProps>) => ({ kind: 'callout', tone: 'info', text }) }
      kernel.registries.fields.registerForReload('fixture-print', note)
      const imageProps = v.strictObject({ fileId: v.string(), alt: v.string(), align: v.literal('end') })
      const image = { name: 'image', kind: 'display', version: 1, exprType: 'record', propsSchema: imageProps,
        displayPrint: (props: v.infer<typeof imageProps>) => ({ kind: 'image', ...props }) }
      kernel.registries.fields.registerForReload('fixture-print', image)
      const fileField = { name: 'file', kind: 'field', version: 1, exprType: { kind: 'list', item: 'file' },
        propsSchema: v.strictObject({}), valueSchema: () => v.array(fileRefSchema) }
      kernel.registries.fields.registerForReload('core-fields', fileField)
      const pdf = Buffer.from('%PDF-1.7\nSynthetic fixture\n%%EOF\n')
      const processedPdf = Buffer.from('%PDF-1.7\nSynthetic fixture with a post-render mark\n%%EOF\n')
      const expectedHash = createHash('sha256').update(processedPdf).digest('hex')
      let invalidOutput = false
      hooks.on(owner, 'document.beforeRender', ({ model }) => {
        expect(Object.keys(model)).toEqual(['options'])
        return { model: { options: { ...model.options, orientation: 'landscape' } } }
      })
      hooks.on(owner, 'document.afterRender', ({ bytes }) => {
        expect(Buffer.from(bytes)).toEqual(pdf)
        return { bytes: invalidOutput ? new Uint8Array([0]) : processedPdf }
      })
      const inactiveHook = vi.fn()
      hooks.on({ id: 'off-print', trust: 'core' }, 'document.beforeRender', inactiveHook)
      const render = vi.fn<(input: unknown) => Promise<Uint8Array>>(async () => pdf)
      const rasterize = vi.fn(async () => [{ page: 1, widthPt: 595.92, heightPt: 842.88, png }])
      kernel.registries.pdfRenderers.registerForReload('pdf-chromium', { name: 'chromium', configSchema: v.strictObject({}), render, rasterize })
      const suggestTemplate = vi.fn<(scope: { prompt?: unknown }, request: AiChatRequest) => AsyncIterable<AiChunk>>(
        async function* (scope, request) {
          expect(scope.prompt).toEqual({ id: 'template.generate', version: 5 })
          expect(request.feature).toBe('template.generate')
          expect(request.responseFormat?.schema.properties).toHaveProperty('sections')
          yield { type: 'text', delta: JSON.stringify({ title: 'Tasarıma hazır belge', paper: 'A4', orientation: 'portrait', sections: [] }) }
          yield { type: 'done' }
        })
      const publicUrl = 'https://document-job.example.test'
      const storage = { name: 'local', driver: createLocalStorage(directory) }
      for (const file of [...files, ...media]) {
        await storage.driver.put(storageKey(file.fileId), new Response(bytesFor(file.fileId)).body ?? expect.unreachable(), { size: file.size, mime: file.mime })
      }
      const assetReads = vi.spyOn(storage.driver, 'get')
      const sessions = createIdentitySessions(database, { masterKey })
      const authorization = kernel.authorization ?? expect.unreachable('Missing authorization')
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, publicUrl, authenticate: createTenantAuthenticator({ database, sessions,
          resolvePermissions: authorization.resolvePermissions }) },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: [...createDocumentReadRoutes({ kernel, storage, masterKey, publicUrl }), ...createDocumentRenderRoutes({ kernel, storageAvailable: true }),
          ...createDocumentTemplateRoutes(kernel), ...createDocumentVerifyRoutes(database), createDocumentDraftPreviewRoute(kernel, storage), createDocumentDraftTemplateOptionsRoute(kernel),
          createPublishedTemplatePreviewRoute(kernel, storage), createDocumentPdfElementsRoute(kernel),
          ...createBuilderAiRoutes(kernel, { chat: suggestTemplate })] })
      const collection = `/api/v1/submissions/${submissionId}/documents`
      const get = (path: string) => app.fetch(new Request(new URL(path, publicUrl), { headers: { cookie } }))
      const readStatus = async (path: string) => v.object({ status: v.string() }).parse(await (await get(path)).json()).status
      const post = (key: string, path = collection, body: object = {}) => app.fetch(new Request(new URL(path, publicUrl), { method: 'POST', body: JSON.stringify(body), headers: {
        cookie, origin: publicUrl, 'x-wf-csrf': csrfToken, 'content-type': 'application/json', 'idempotency-key': key,
      } }))
      const grantRole = (permissions: string[]) => pool.query('UPDATE core.roles SET permissions = $3::text[] WHERE tenant_id = $1 AND id = $2',
        [tenantId, roleId, permissions])
      await grantRole(['submissions:read', 'documents:read'])
      expect((await post('no-generate')).status).toBe(403)
      await grantRole(['submissions:read', 'documents:read', 'documents:generate'])
      const accepted = await post('same-request')
      expect(accepted.status).toBe(202)
      const first = v.object({ id: v.string(), status: v.literal('queued') }).parse(await accepted.json())
      expect(await (await post('same-request')).json()).toEqual(first)
      const status = accepted.headers.get('location') ?? expect.unreachable('Missing location')
      expect(await (await get(status)).json()).toEqual(first)
      expect(await (await get(collection)).json()).toEqual({ items: [], nextCursor: null, generationAvailable: true, revocationAvailable: false })
      const outbox = kernel.events.outbox ?? expect.unreachable('Missing outbox')
      const processor = new EventProcessor(outbox, kernel.events.consumers)
      await queue.start()
      const delivery = registerDocumentRenderRequests(kernel.events.consumers, queue)
      const worker = createDocumentRenderJob({ database, kernel, storage, publicUrl })
      stop = await startDocumentRenderWorker(queue, worker, () => expect.unreachable('Document job failed'))
      const placeTenant = (placement: string) => pool.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, placement])
      const renderSignal = new AbortController().signal
      async function dispatch(id: string) {
        const [row] = await pool.query(`SELECT payload FROM core.outbox
          WHERE tenant_id = $1 AND type = 'core.document_render_requested' AND payload#>>'{subject,id}' = $2`, [tenantId, id])
        await processor.consume(delivery.id, eventEnvelopeSchema.parse(row?.payload))
      }
      const earlyJob = { tenantId, documentId: first.id }
      await placeTenant('dedicated:pdf-fixture')
      try {
        await worker.handle(earlyJob, renderSignal)
        await worker.markExhausted(earlyJob)
        expect(render).not.toHaveBeenCalled()
        expect(await readStatus(status)).toBe('queued')
      } finally { await placeTenant('shared') }
      await dispatch(first.id)
      await expect.poll(() => readStatus(status), { timeout: 6000 }).toBe('ready')
      expect(render).toHaveBeenCalledOnce()
      expect(render.mock.calls[0]?.[0]).toMatchObject({ orientation: 'landscape' })
      const { html, assets } = v.object({ html: v.string(), assets: v.record(v.unknown()) }).parse(render.mock.calls[0]?.[0])
      expect(html).toContain('<dd>Başvuru (tr) &lt;Tasarım&gt;\nHayır\n0</dd>')
      const calloutText = '<aside role="note" data-tone="info">İnceleme notu</aside>'
      expect(html).toContain(calloutText)
      expect(html.indexOf(calloutText)).toBeLessThan(html.indexOf('<dt>Ayrıntı</dt>'))
      expect(html).not.toMatch(/Dahili işaret|Gizli yanıt/u)
      expect(cells).toHaveBeenCalledExactlyOnceWith(values.details, { prefix: 'Başvuru' }, 'tr')
      const imagePath = `attachments/${photo.fileId}.png`
      const webpPath = `attachments/${secondPhoto.fileId}.webp`
      const coverPath = `attachments/${cover.fileId}.png`
      expect(html).toContain(`<figure data-align="end"><img src="${coverPath}" alt="Kapak &amp; giriş"/></figure>`)
      expect(html.match(new RegExp(`src="${coverPath}"`, 'gu'))).toHaveLength(1)
      expect(html.match(new RegExp(`src="${imagePath}"`, 'gu'))).toHaveLength(1)
      expect(html).toContain('Sonraki yayın için alternatif')
      expect(html).toContain('Çalışma alanı için alternatif')
      expect(html).toContain('Ek için alternatif')
      expect(html).not.toContain('Gizli görsel açıklaması')
      expect(html).toContain(`src="${imagePath}"`)
      expect(html).toContain(`src="${webpPath}"`)
      expect(html).toContain(mismatch.name)
      expect(html).toContain('Açıklama.txt')
      expect(html).toContain(`${photo.size} bayt`)
      expect(html).not.toContain('Gizli imza.png')
      expect(assets).toEqual({ [coverPath]: new Uint8Array(png), [imagePath]: new Uint8Array(png), [webpPath]: new Uint8Array(webp) })
      expect(assetReads.mock.calls).toEqual([[storageKey(cover.fileId)], [storageKey(photo.fileId)], [storageKey(secondPhoto.fileId)]])
      expect(inactiveHook).not.toHaveBeenCalled()
      const signed = v.object({ url: v.string() }).parse(await (await get(`/api/v1/documents/${first.id}/url`)).json())
      expect(Buffer.from(await (await get(signed.url)).arrayBuffer())).toEqual(processedPdf)
      expect(await pool.query('SELECT sha256 FROM core.documents WHERE tenant_id = $1 AND id = $2', [tenantId, first.id])).toEqual([{ sha256: expectedHash }])
      expect(await (await get(collection)).json()).toMatchObject({ items: [{ id: first.id, templateName: 'Otomatik PDF', downloadable: true }], nextCursor: null })
      const repeated = v.object({ id: v.string() }).parse(await (await post('same-source-new-job')).json())
      await dispatch(repeated.id)
      await expect.poll(() => readStatus(`/api/v1/document-jobs/${repeated.id}`), { timeout: 6000 }).toBe('ready')
      expect(render.mock.calls[0]?.[0]).toEqual(render.mock.calls[1]?.[0])
      expect(await pool.query('SELECT sha256 FROM core.documents WHERE tenant_id = $1 AND id = $2', [tenantId, repeated.id])).toEqual([{ sha256: expectedHash }])
      const bad = v.object({ id: v.string() }).parse(await (await post('bad-bytes')).json())
      invalidOutput = true
      await dispatch(bad.id)
      await expect.poll(() => readStatus(`/api/v1/document-jobs/${bad.id}`), { timeout: 6000 }).toBe('failed')
      invalidOutput = false
      expect((await get(`/api/v1/documents/${bad.id}/url`)).status).toBe(404)
      const requested = await post('new-request')
      const second = v.object({ id: v.string() }).parse(await requested.json())
      await pool.query('UPDATE core.submissions SET revision = revision + 1 WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId])
      await dispatch(second.id)
      await expect.poll(() => readStatus(`/api/v1/document-jobs/${second.id}`), { timeout: 6000 }).toBe('failed')
      expect(render).toHaveBeenCalledTimes(3)
      const third = v.object({ id: v.string() }).parse(await (await post('permission-change')).json())
      render.mockImplementationOnce(async () => {
        await grantRole(['submissions:read', 'documents:read'])
        return pdf
      })
      await dispatch(third.id)
      await expect.poll(() => readStatus(`/api/v1/document-jobs/${third.id}`), { timeout: 6000 }).toBe('failed')
      expect(render).toHaveBeenCalledTimes(4)
      const published = await pool.query('SELECT id FROM core.documents WHERE tenant_id = $1', [tenantId])
      expect(published).toHaveLength(2)
      expect(published).toEqual(expect.arrayContaining([{ id: first.id }, { id: repeated.id }]))

      const qrVersionId = newId('fv')
      const qrSubmissionId = newId('sub')
      const qrSchema = { ...base, print: { ...base.print, showQr: true } }
      const brandThemeId = newId('thm')
      const brandLogoId = newId('fil')
      await storage.driver.put(storageKey(brandLogoId), new Response(png).body ?? expect.unreachable(), { size: png.length, mime: 'image/png' })
      await pool.query("INSERT INTO core.themes (id, tenant_id, name, tokens) VALUES ($1,$2,'Print theme','{}')", [brandThemeId, tenantId])
      await pool.query(`INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, sha256, status, owner_type, owner_id)
        VALUES ($1,$2,'local',$3,'brand.png','image/png',$4,$5,'clean','theme',$6)`,
      [brandLogoId, tenantId, storageKey(brandLogoId), png.length, createHash('sha256').update(png).digest('hex'), brandThemeId])
      await pool.query('UPDATE core.themes SET logo_file_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, brandThemeId, brandLogoId])
      await pool.query('UPDATE core.forms SET theme_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, brandThemeId])
      await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
        VALUES ($1,$2,$3,3,$4,'fixture-qr','{}',0,'fixture')`, [qrVersionId, tenantId, formId, qrSchema])
      await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta)
        VALUES ($1,$2,$3,$4,2,'{}','{}')`, [qrSubmissionId, tenantId, formId, qrVersionId])
      await pool.query("INSERT INTO core.installation_settings (public_url) VALUES ('https://published.example.test')")
      await grantRole(['submissions:read', 'documents:read', 'documents:generate'])
      const qrJob = v.object({ id: v.string() }).parse(await (await post('verify-qr', `/api/v1/submissions/${qrSubmissionId}/documents`)).json())
      await dispatch(qrJob.id)
      await expect.poll(() => readStatus(`/api/v1/document-jobs/${qrJob.id}`), { timeout: 6000 }).toBe('ready')
      expect(render.mock.lastCall?.[0]).toMatchObject({
        footerHtml: expect.stringContaining('data:image/svg+xml;base64,'),
        headerHtml: expect.stringContaining('data:image/png;base64,' + png.toString('base64')), marginsMm: { bottom: 32 },
      })
      const [registered] = await pool.query('SELECT verify_code, sha256 FROM core.documents WHERE tenant_id = $1 AND id = $2', [tenantId, qrJob.id])
      const code = v.string().parse(registered?.verify_code)
      const verified = await app.fetch(new Request('https://published.example.test/api/public/v1/verify/' + code))
      expect(await verified.json()).toMatchObject({ sha256: expectedHash, submissionNumber: 2, status: 'valid' })

      const designerPackage = new URL('../../../plugins/pdf-designer/dist/', import.meta.url)
      const designerManifest = parsePluginManifest(JSON.parse(await readFile(new URL('plugin.json', designerPackage), 'utf8')))
      const bundle: unknown = await import(/* @vite-ignore */ new URL('server.js', designerPackage).href)
      const setup = v.object({ default: v.custom<(context: object) => void | Promise<void>>(value => typeof value === 'function') }).parse(bundle).default
      const designer = createServerContext(designerManifest, kernel.registries, new ServiceRegistry(), { reloading: true })
      await setup(designer.context)
      designer.seal()
      candidates.set('pdf-designer', 'fixture-designer')
      await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
        VALUES ('pdf-designer','0.1.0','core','{}','installed','fixture-designer')`)
      await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'pdf-designer',true)", [tenantId])
      const designedTemplateId = newId('dt')
      const definition = {
        paper: 'A4', orientation: 'portrait', marginsMm: { top: 16, right: 16, bottom: 30, left: 16 },
        styles: { fontFamily: 'sans', baseSizePt: 11, textColor: '#182038', accentColor: '#2743CE', lineHeight: 1.4 },
        header: [], footer: [{ type: 'qr', content: 'verify', sizeMm: 25 }],
        body: [
          { type: 'text', content: { tr: 'Yayımlanmış şablon 1 · {{ details.privateMetadata }}{{ secret.title }}' } },
          { type: 'field', key: 'details', display: 'labelValue' },
          { type: 'image', source: { fileId: cover.fileId }, widthMm: 35 },
          { type: 'image', source: { fileId: nextVersion.fileId }, widthMm: 35 },
          { type: 'image', source: { fieldKey: 'sensitive_attachment' }, widthMm: 35 },
        ],
      }
      await database.withTenant(tenantId, async tx => {
        await tx.query(`INSERT INTO core.document_templates (id, tenant_id, form_id, name, kind, current_version)
          VALUES ($1,$2,$3,'Teslim belgesi','designed',1)`, [designedTemplateId, tenantId, formId])
        await tx.query(`INSERT INTO core.document_template_versions (tenant_id, template_id, version, definition)
          VALUES ($1,$2,1,$3), ($1,$2,2,$4)`, [tenantId, designedTemplateId, definition,
          { ...definition, body: [{ type: 'text', content: { tr: 'Yayımlanmış şablon 2' } }] }])
      })
      const designedResponse = await post('designed-v1', collection, { templateId: designedTemplateId })
      expect(designedResponse.status).toBe(202)
      const designedJob = v.object({ id: v.string() }).parse(await designedResponse.json())
      await pool.query('UPDATE core.document_templates SET current_version = 2 WHERE tenant_id = $1 AND id = $2', [tenantId, designedTemplateId])
      await dispatch(designedJob.id)
      await expect.poll(() => readStatus(`/api/v1/document-jobs/${designedJob.id}`), { timeout: 6000 }).toBe('ready')
      const design = v.object({ html: v.string(), footerHtml: v.string() }).parse(render.mock.lastCall?.[0])
      expect(design.html).toContain('Yayımlanmış şablon 1')
      expect(design.html).toContain('Başvuru (tr) &lt;Tasarım&gt;')
      expect(design.html).toContain(coverPath)
      expect(design.footerHtml).toContain('<svg class="print-qr"')
      expect(design.html).not.toMatch(/Yayımlanmış şablon 2|Dahili işaret|Gizli yanıt|Gizli imza/u)
      expect(design.html).not.toContain(nextVersion.fileId)
      const [storedDesign] = await pool.query('SELECT template_version, verify_code FROM core.documents WHERE tenant_id = $1 AND id = $2', [tenantId, designedJob.id])
      expect(storedDesign?.template_version).toBe(1)
      const regeneratePath = `/api/v1/documents/${designedJob.id}/regenerate`
      await grantRole(['submissions:read', 'documents:read'])
      expect((await post('no-regenerate', regeneratePath)).status).toBe(403)
      await grantRole(['submissions:read', 'documents:read', 'documents:generate'])
      const clone = await post('regenerate-v1', regeneratePath)
      expect(clone.status).toBe(202)
      const regenerated = v.object({ id: v.string(), status: v.literal('queued') }).parse(await clone.json())
      expect(regenerated.id).not.toBe(designedJob.id)
      expect(await (await post('regenerate-v1', regeneratePath)).json()).toEqual(regenerated)
      await dispatch(regenerated.id)
      await expect.poll(() => readStatus(`/api/v1/document-jobs/${regenerated.id}`), { timeout: 6000 }).toBe('ready')
      expect(await pool.query('SELECT id, template_version FROM core.documents WHERE tenant_id = $1 AND id = ANY($2::text[]) ORDER BY id',
        [tenantId, [designedJob.id, regenerated.id]])).toEqual([{ id: designedJob.id, template_version: 1 }, { id: regenerated.id, template_version: 1 }])
      const designedCode = v.string().parse(storedDesign?.verify_code)
      const designedVerify = await app.fetch(new Request('https://published.example.test/api/public/v1/verify/' + designedCode))
      expect(await designedVerify.json()).toMatchObject({ sha256: expectedHash, submissionNumber: 1, status: 'valid' })

      const templates = '/api/v1/document-templates'
      const initialDesign = { formId, name: 'Sürüm denemesi', definition }
      expect((await post('design-no-access', templates, initialDesign)).status).toBe(403)
      await grantRole(['documents:manage'])
      const createdTemplate = await post('design-create', templates, initialDesign)
      expect(createdTemplate.status).toBe(201)
      const created = v.object({ id: v.string(), version: v.number() }).parse(await createdTemplate.json())
      expect(created.version).toBe(1)
      expect(await (await post('design-create', templates, initialDesign)).json()).toMatchObject(created)
      const editorResource = templates + '/' + created.id
      const loadedTemplate = await get(editorResource)
      expect(loadedTemplate.status).toBe(200)
      const tag = loadedTemplate.headers.get('etag') ?? expect.unreachable('Expected the published template revision')
      expect(await loadedTemplate.json()).toMatchObject({ name: 'Sürüm denemesi', definition })
      const patchTemplate = (name: string) => app.fetch(new Request(new URL(editorResource, publicUrl), {
        method: 'PATCH', headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken, 'content-type': 'application/json', 'if-match': tag },
        body: JSON.stringify({ name, definition }),
      }))
      const updates = await Promise.all([patchTemplate('Yeni sürüm A'), patchTemplate('Yeni sürüm B')])
      expect(updates.map(response => response.status).sort()).toEqual([200, 409])
      expect(await (await get(editorResource)).json()).toMatchObject({ id: created.id, version: 2 })
      expect(await (await get(templates + '?formId=' + formId)).json()).toMatchObject({ items: expect.arrayContaining([{
        id: created.id, formId, name: expect.stringMatching(/^Yeni sürüm [AB]$/u), kind: 'designed', version: 2,
      }]) })
      expect(await pool.query(`
        SELECT version, definition FROM core.document_template_versions WHERE tenant_id = $1 AND template_id = $2 ORDER BY version
      `, [tenantId, created.id])).toEqual([{ version: 1, definition }, { version: 2, definition }])

      const draft = { ...base, pages: [{ id: 'pg_01', children: ['nd_01', 'nd_02'] }], nodes: {
        nd_01: { id: 'nd_01', kind: 'field', type: 'fixture-print/details', typeVersion: 1, props: { prefix: 'Örnek' },
          key: 'details', label: { tr: 'Ayrıntı' }, layout: { span: 12 } },
        nd_02: { id: 'nd_02', kind: 'field', type: 'fixture-print/details', typeVersion: 1, props: { prefix: 'Hassas' },
          key: 'secret', sensitive: true, layout: { span: 12 } },
      }, print: { ...base.print, orientation: 'landscape' } }
      await pool.query('UPDATE core.forms SET draft_schema = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, draft])
      const counts = () => pool.query(`SELECT
        (SELECT count(*) FROM core.documents WHERE tenant_id = $1) AS documents,
        (SELECT count(*) FROM core.document_render_jobs WHERE tenant_id = $1) AS jobs,
        (SELECT count(*) FROM core.submissions WHERE tenant_id = $1) AS responses,
        (SELECT count(*) FROM core.files WHERE tenant_id = $1) AS files`, [tenantId])
      const before = await counts()
      const preview = (rev: number, definition?: Record<string, unknown>) => app.fetch(new Request(new URL(`/api/v1/forms/${formId}/draft/print-preview`, publicUrl), {
        method: 'POST', headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' },
        body: JSON.stringify({ rev, definition, sampleValues: { details: { title: 'Örnek değer' }, secret: { title: 'Gizli taslak' } } }),
      }))
      await grantRole(['forms:read'])
      const pdfElements = `/api/v1/forms/${formId}/draft/pdf-elements`
      expect((await get(pdfElements)).status).toBe(403)
      await grantRole(['forms:read', 'documents:manage'])
      const catalogue = await get(pdfElements)
      expect(catalogue.status).toBe(200)
      expect(await catalogue.json()).toEqual({ items: [
        { name: 'fixture-print/notice', pluginId: 'fixture-print', label: { tr: 'Belge notu' }, icon: 'file', defaultProps: { text: 'Not' } },
      ] })
      expect((await get(`/api/v1/forms/${newId('frm')}/draft/pdf-elements`)).status).toBe(404)
      await grantRole(['forms:read'])
      expect((await preview(42)).status).toBe(409)
      expect(rasterize).not.toHaveBeenCalled()
      await grantRole(['submissions:read'])
      expect((await preview(0)).status).toBe(403)
      await grantRole(['forms:read'])
      const raster = await preview(0)
      expect(raster.status).toBe(200)
      expect(raster.headers.get('cache-control')).toBe('no-store')
      expect(await raster.json()).toEqual({ rev: 0, pages: [{ page: 1, widthPt: 595.92, heightPt: 842.88, png: png.toString('base64') }] })
      expect(rasterize).toHaveBeenCalledExactlyOnceWith(pdf, { dpi: 96 }, {}, expect.any(AbortSignal))
      const previewInput = v.object({ html: v.string(), orientation: v.string() }).parse(render.mock.lastCall?.[0])
      expect(previewInput.orientation).toBe('landscape')
      expect(previewInput.html).toContain('Örnek (tr) Örnek değer')
      expect(previewInput.html).not.toContain('Gizli taslak')
      expect(await counts()).toEqual(before)

      const workingCopy = { ...definition, body: [
        { type: 'text', content: { tr: 'Çalışma kopyası {{ secret.title }}' } },
        { type: 'field', key: 'details', display: 'labelValue' },
        { type: 'image', source: { fileId: cover.fileId }, widthMm: 35 },
        { type: 'image', source: { fileId: otherWorkspace.fileId }, widthMm: 35 },
      ] }
      expect((await preview(0, workingCopy)).status).toBe(403)
      await grantRole(['forms:read', 'documents:manage'])
      expect((await preview(0, workingCopy)).status).toBe(200)
      const workingInput = v.object({ html: v.string(), orientation: v.string() }).parse(render.mock.lastCall?.[0])
      expect(workingInput.orientation).toBe('portrait')
      expect(workingInput.html).toContain('Çalışma kopyası')
      expect(workingInput.html).toContain('Örnek (tr) Örnek değer')
      expect(workingInput.html).toContain(coverPath)
      expect(workingInput.html).not.toContain('Gizli taslak')
      expect(workingInput.html).not.toContain(otherWorkspace.fileId)
      expect(await counts()).toEqual(before)

      const aiPath = `/api/v1/forms/${formId}/ai/template`
      const instruction = { rev: 0, locale: 'tr', instruction: 'İki sütunlu teslim belgesi öner.' }
      expect((await post('template-no-ai', aiPath, instruction)).status).toBe(403)
      await grantRole(['forms:read', 'documents:manage', 'ai:use'])
      expect((await post('template-bad-locale', aiPath, { ...instruction, locale: 'ja' })).status).toBe(422)
      expect((await post('template-stale', aiPath, { ...instruction, rev: 1 })).status).toBe(409)
      await pool.query("UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = 'pdf-designer'", [tenantId])
      expect((await post('template-no-plugin', aiPath, instruction)).status).toBe(503)
      await pool.query("UPDATE core.tenant_plugins SET enabled = true WHERE tenant_id = $1 AND plugin_id = 'pdf-designer'", [tenantId])
      expect(suggestTemplate).not.toHaveBeenCalled()
      const templateSuggestion = await post('template-suggestion', aiPath, instruction)
      const suggestion = v.object({ rev: v.number(), definition: v.record(v.unknown()) }).parse(await templateSuggestion.json())
      expect(templateSuggestion.status).toBe(200)
      expect(templateSuggestion.headers.get('Cache-Control')).toBe('no-store')
      expect(suggestion).toMatchObject({ rev: 0, definition: {
        body: expect.arrayContaining([{ type: 'heading', level: 1, content: { tr: 'Tasarıma hazır belge' } }]),
      } })
      expect((await preview(suggestion.rev, suggestion.definition)).status).toBe(200)
      expect(v.object({ html: v.string() }).parse(render.mock.lastCall?.[0]).html).toContain('Tasarıma hazır belge')
      expect(await counts()).toEqual(before)
      await grantRole(['forms:read', 'documents:manage'])

      const submittedDesign = { ...workingCopy, body: [...workingCopy.body, { type: 'image', source: { fieldKey: 'attachments' }, widthMm: 30 }] }
      const realPreview = (forForm = formId, extra = {}) => app.fetch(new Request(new URL(`/api/v1/forms/${forForm}/draft/print-preview`, publicUrl), {
        method: 'POST', headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' },
        body: JSON.stringify({ rev: 0, definition: submittedDesign, submissionId, ...extra }),
      }))
      expect((await realPreview()).status).toBe(403)
      await grantRole(['forms:read', 'documents:manage', 'submissions:read'])
      expect((await realPreview()).status).toBe(403)
      await grantRole(['forms:read', 'documents:manage', 'submissions:read', 'documents:read'])
      expect((await realPreview(formId, { sampleValues: {} })).status).toBe(422)
      const foreignForm = newId('frm')
      await pool.query(`INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
        VALUES ($1,$2,$3,'Independent form','independent-form','draft',$4,'fixture')`, [foreignForm, tenantId, workspaceId, draft])
      expect((await realPreview(foreignForm)).status).toBe(404)
      const actualPage = await realPreview()
      expect(actualPage.status).toBe(200)
      expect(actualPage.headers.get('cache-control')).toBe('no-store')
      const actualInput = v.object({ html: v.string(), assets: v.record(v.unknown()) }).parse(render.mock.lastCall?.[0])
      expect(actualInput.html).toContain('Başvuru (tr) &lt;Tasarım&gt;')
      expect(actualInput.html).not.toMatch(/Gizli yanıt|Örnek değer/u)
      expect(Object.keys(actualInput.assets)).toContain(imagePath)
      expect(Object.keys(actualInput.assets)).toContain(coverPath)
      expect(Object.keys(actualInput.assets)).not.toContain(`attachments/${otherWorkspace.fileId}.png`)
      expect(await counts()).toEqual(before)

      const publishedPdf = await post('published-preview', editorResource + '/preview', { submissionId })
      expect(publishedPdf.status).toBe(200)
      expect(publishedPdf.headers.get('content-type')).toBe('application/pdf')
      expect(publishedPdf.headers.get('cache-control')).toBe('no-store')
      expect(Buffer.from(await publishedPdf.arrayBuffer())).toEqual(pdf)
      expect((await post('wrong-form-preview', editorResource + '/preview', { formId: foreignForm })).status).toBe(404)
      expect(await counts()).toEqual(before)
      await grantRole(['forms:read'])
      expect((await post('published-preview-denied', editorResource + '/preview')).status).toBe(403)
      const draftWithDesign = { ...draft, print: { ...draft.print, defaultTemplateId: designedTemplateId } }
      await pool.query('UPDATE core.forms SET draft_schema = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, draftWithDesign])
      expect((await preview(0)).status).toBe(200)
      const selectedInput = v.object({ html: v.string() }).parse(render.mock.lastCall?.[0])
      expect(selectedInput.html).toContain('Yayımlanmış şablon 2')
      expect(selectedInput.html).not.toContain('Çalışma kopyası')
      expect(await counts()).toEqual(before)

      await grantRole(['forms:read', 'documents:manage'])
      const templateChange = (path: string, method: 'DELETE' | 'POST', etag: string) => app.fetch(new Request(new URL(path, publicUrl), {
        method, headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken, 'if-match': etag },
      }))
      const currentTag = (await get(editorResource)).headers.get('etag') ?? expect.unreachable('Expected the current template revision')
      const removed = await templateChange(editorResource, 'DELETE', currentTag)
      expect(removed.status).toBe(204)
      const archiveTag = removed.headers.get('etag') ?? expect.unreachable('Expected the archived revision')
      expect(archiveTag).not.toBe(currentTag)
      expect((await templateChange(editorResource, 'DELETE', currentTag)).status).toBe(409)
      const activeTemplates = await get(templates + '?formId=' + formId)
      expect(activeTemplates.status).toBe(200)
      expect(await activeTemplates.json()).not.toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ id: created.id })]) })
      const printOptions = await get(`/api/v1/forms/${formId}/draft/print-templates`)
      expect(printOptions.status).toBe(200)
      expect(await printOptions.json()).not.toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ id: created.id })]) })
      const editArchived = await app.fetch(new Request(new URL(editorResource, publicUrl), {
        method: 'PATCH', headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken, 'content-type': 'application/json', 'if-match': archiveTag },
        body: JSON.stringify({ name: 'Archived version', definition }),
      }))
      expect(editArchived.status).toBe(409)
      expect(await (await get(templates + '?formId=' + formId + '&status=archived')).json()).toMatchObject({ items: [
        { id: created.id, version: 2, archivedAt: expect.any(String) },
      ] })
      const archivedDetail = await get(editorResource)
      expect(archivedDetail.headers.get('etag')).toBe(archiveTag)
      expect(await archivedDetail.json()).toMatchObject({ id: created.id, version: 2, definition, archivedAt: expect.any(String) })
      const restored = await templateChange(editorResource + '/restore', 'POST', archiveTag)
      expect(restored.status).toBe(200)
      expect(restored.headers.get('etag')).not.toBe(currentTag)
      expect(await restored.json()).toMatchObject({ id: created.id, version: 2, definition })
      expect(await (await get(templates + '?formId=' + formId + '&status=archived')).json()).toMatchObject({ items: [] })
      expect(await counts()).toEqual(before)
      await grantRole(['forms:read'])

      const sharedTemplate = newId('dt')
      await database.withTenant(tenantId, async tx => {
        await tx.query(`INSERT INTO core.document_templates (id, tenant_id, form_id, name, kind, current_version)
          VALUES ($1,$2,NULL,'Shared auto layout','auto',1)`, [sharedTemplate, tenantId])
        await tx.query(`INSERT INTO core.document_template_versions (tenant_id, template_id, version, definition)
          VALUES ($1,$2,1,'{}')`, [tenantId, sharedTemplate])
      })
      const templatesPath = `/api/v1/forms/${formId}/draft/print-templates`
      const firstOptions = await get(templatesPath + '?limit=1')
      expect(firstOptions.status).toBe(200)
      const list = v.strictObject({ items: v.array(v.strictObject({ id: v.string(), name: v.string() })), nextCursor: v.string().nullable() })
      const firstOption = list.parse(await firstOptions.json())
      expect(firstOption.items).toHaveLength(1)
      expect(firstOption.nextCursor).toBeTruthy()
      const secondOption = list.parse(await (await get(templatesPath + '?limit=1&cursor=' + firstOption.nextCursor)).json())
      expect(secondOption.items).toHaveLength(1)
      expect(secondOption.items[0]?.id).not.toBe(firstOption.items[0]?.id)
      const options = list.parse(await (await get(templatesPath)).json())
      expect(options.items).toEqual(expect.arrayContaining([
        { id: sharedTemplate, name: 'Shared auto layout' }, { id: `dt_${formId.slice(4)}`, name: 'Otomatik PDF' },
        { id: designedTemplateId, name: 'Teslim belgesi' },
      ]))
      expect(options.nextCursor).toBeNull()
      await grantRole(['forms:read', 'documents:manage'])
      const sharedDesignResponse = await post('make-shared-design', templates, { name: 'Shared design', definition })
      expect(sharedDesignResponse.status).toBe(201)
      const sharedDesign = v.object({ id: v.string() }).parse(await sharedDesignResponse.json())
      const previewShared = templates + '/' + sharedDesign.id + '/preview'
      expect((await post('no-form-for-shared-preview', previewShared)).status).toBe(422)
      expect((await post('sample-for-shared-preview', previewShared, { formId, sampleValues: { details: { title: 'Örnek değer' } } })).status).toBe(200)
      expect(await counts()).toEqual(before)
      await grantRole(['submissions:read'])
      expect((await get(templatesPath)).status).toBe(403)

      await grantRole(['submissions:read', 'documents:read', 'documents:generate'])
      const moving = await post('move-during-render')
      expect(moving.status).toBe(202)
      const { id: movingDocument } = v.object({ id: v.string() }).parse(await moving.json())
      const movingPath = `/api/v1/document-jobs/${movingDocument}`
      const movingJob = { tenantId, documentId: movingDocument }
      render.mockImplementationOnce(async () => {
        await placeTenant('dedicated:pdf-fixture')
        return pdf
      })
      try {
        await worker.handle(movingJob, renderSignal)
        expect(await readStatus(movingPath)).toBe('queued')
        expect(await pool.query('SELECT id FROM core.documents WHERE tenant_id = $1 AND id = $2', [tenantId, movingDocument])).toEqual([])
        expect(await pool.query("SELECT id FROM core.files WHERE tenant_id = $1 AND owner_type = 'document' AND owner_id = $2", [tenantId, movingDocument])).toEqual([])
      } finally { await placeTenant('shared') }
      const [reservation] = await pool.query(`SELECT verify_code FROM core.document_verification_locations
        WHERE tenant_id = $1 AND document_id = $2`, [tenantId, movingDocument])
      const reservedCode = v.string().parse(reservation?.verify_code)
      expect((await app.fetch(new Request(publicUrl + '/api/public/v1/verify/' + reservedCode))).status).toBe(404)
      await worker.handle(movingJob, renderSignal)
      expect(await pool.query('SELECT verify_code FROM core.documents WHERE tenant_id = $1 AND id = $2', [tenantId, movingDocument]))
        .toEqual([{ verify_code: reservedCode }])
      expect(await readStatus(movingPath)).toBe('ready')
    } finally { await stop?.(); await queue.close(); await realKernel.stop(); await rm(directory, { recursive: true, force: true }) }
  })
})
