import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePool, TenantContentRouter } from '@wrongform/kernel'
import { createDocumentTemplateRoutes, createHttpApp, createLocalStorage, createPdfOverlaySourceRoutes, createTenantAuthenticator } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const pdf = Buffer.from('%PDF-1.7\n' +
  '1 0 obj\n<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R] >> >>\nendobj\n' +
  '2 0 obj\n<< /Type /Pages /Count 1 /Kids [3 0 R] >>\nendobj\n' +
  '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Annots [4 0 R] >>\nendobj\n' +
  '4 0 obj\n<< /Type /Annot /Subtype /Widget /FT /Tx /T (ApplicantName) /Rect [25 120 255 144] /P 3 0 R >>\nendobj\n' +
  'trailer\n<< /Root 1 0 R /Size 5 >>\n%%EOF\n')
const installed = { id: 'pdf-overlay', package: '@wrongform/plugin-pdf-overlay', version: '0.1.0', trust: 'core' } as const
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64')
const uploadReceipt = v.strictObject({
  fileId: v.string(), name: v.string(), mime: v.literal('application/pdf'), size: v.number(), status: v.literal('clean'),
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each(['shared', 'assigned'] as const)(
  'authorizes and verifies private PDF overlay sources by form and tenant (%s)', { timeout: 25_000 }, async mode => {
    await withTestDatabase(async ({ pool: authority }) => {
      if (mode === 'shared') await exerciseOverlaySources(authority, authority)
      else await withTestDatabase(async ({ pool }) => exerciseOverlaySources(pool, authority))
    })
  })

async function exerciseOverlaySources(pool: DatabasePool, authority: DatabasePool) {
  await runCoreMigrations(authority)
  const masterKey = Buffer.alloc(32, 63)
  const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(authority, masterKey)
  let content: Pick<TenantContentRouter, 'read' | 'write'> | undefined
  if (pool !== authority) {
    await runCoreMigrations(pool)
    const [form] = await authority.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const workspaceId = v.string().parse(form?.workspace_id)
    await authority.query("UPDATE core.tenants SET db_target = 'dedicated:overlay-fixture' WHERE id = $1", [tenantId])
    await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
    await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspaceId, tenantId])
    await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'assigned-form','Assigned form','draft',$4,'fixture')`, [formId, tenantId, workspaceId, emptySchema('en')])
    const target = identityDatabase(pool)
    content = { read: (id, _, run) => target.withTenant(id, run, { snapshot: true }), write: (id, _, run) => target.withTenant(id, run) }
  }
  const directory = await mkdtemp(join(tmpdir(), 'wf-overlay-files-'))
  const deploy = fileURLToPath(new URL('../../../deploy/', import.meta.url))
  const core = await createWrongformKernel({ directory: deploy, database, installationPool: authority, plugins: [installed],
    corePackages: new Map([[installed.id, installed.package]]), hookLogger: { warn() {}, error() {} },
  })
  try {
    const kernel = { ...core, isCurrentPlugin: (id: string, digest: string | null) =>
      id === 'pdf-chromium' ? digest === 'fixture-raster' : core.isCurrentPlugin?.(id, digest) === true }
    const rasterize = vi.fn(async () => [{ page: 1, widthPt: 595, heightPt: 842, png }])
    kernel.registries.pdfRenderers.registerForReload('pdf-chromium', { name: 'chromium', configSchema: v.strictObject({}), render: async () => pdf, rasterize })
    await authority.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
      VALUES ('pdf-chromium','0.1.0','core','{}','installed','fixture-raster')`)
    await authority.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'pdf-chromium',true)", [tenantId])
    expect(kernel.plugins.status(installed.id)).toEqual({ state: 'ready' })
    await authority.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'pdf-overlay',true)", [tenantId])
    const schema = emptySchema('en')
    const draft = { ...schema, pages: [{ id: 'pg_01', children: ['nd_01', 'nd_02', 'nd_03'] }], nodes: {
      nd_01: { id: 'nd_01', kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {},
        key: 'name', label: { en: 'Applicant name' }, layout: { span: 12 } },
      nd_02: { id: 'nd_02', kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {},
        key: 'applicant_name', sensitive: true, layout: { span: 12 } },
      nd_03: { id: 'nd_03', kind: 'section', type: 'core-display/section', typeVersion: 1, props: {},
        children: ['nd_04'], print: { hidden: true }, layout: { span: 12 } },
      nd_04: { id: 'nd_04', kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {},
        key: 'ignored', label: { en: 'Applicant name' }, layout: { span: 12 } },
    } }
    await pool.query('UPDATE core.forms SET draft_schema = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, draft])
    const storage = { name: 'local', driver: createLocalStorage(directory) }
    const publicUrl = 'https://overlay.example.test'
    const authorization = kernel.authorization ?? expect.unreachable('Missing authorization')
    const sessions = createIdentitySessions(database, { masterKey })
    const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests, publicUrl, authenticate: createTenantAuthenticator({ database, sessions,
        resolvePermissions: authorization.resolvePermissions }) },
      rateLimiter: createRateLimiter(database, { secret: masterKey }),
      routes: [...createPdfOverlaySourceRoutes({ kernel, storage, scanFiles: false, ...(content && { content }) }), ...createDocumentTemplateRoutes(kernel, storage, content)],
    })
    const path = `/api/v1/forms/${formId}/draft/pdf-sources`
    const get = (resource: string) => app.fetch(new Request(publicUrl + resource, { headers: { cookie } }))
    const post = (body: Buffer, key: string) => app.fetch(new Request(publicUrl + path, { method: 'POST', body: new Uint8Array(body),
      headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken, 'content-type': 'application/pdf',
        'x-wf-filename': encodeURIComponent('Başvuru.pdf'), 'idempotency-key': key } }))
    expect((await get(path)).status).toBe(403)
    expect((await post(pdf, 'denied')).status).toBe(403)
    await authority.query("UPDATE core.roles SET permissions = ARRAY['forms:read','documents:manage'] WHERE tenant_id = $1 AND id = $2",
      [tenantId, roleId])
    expect((await post(Buffer.from('not a PDF'), 'invalid')).status).toBe(422)
    const accepted = await post(pdf, 'source')
    expect(accepted.status).toBe(201)
    expect(accepted.headers.get('cache-control')).toBe('no-store')
    const file = uploadReceipt.parse(await accepted.json())
    const { fileId } = file
    expect(await (await post(pdf, 'source')).json()).toEqual(file)
    expect(await pool.query('SELECT id FROM core.files WHERE tenant_id = $1 AND owner_type = $2', [tenantId, 'template'])).toEqual([{ id: fileId }])
    if (content) expect(await authority.query('SELECT id FROM core.files WHERE tenant_id = $1', [tenantId])).toEqual([])
    const foreignTenant = newId('tnt')
    const foreignFile = newId('fil')
    await pool.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,'other-company','Other company','active','realtime-test')",
      [foreignTenant])
    await pool.query(`INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, sha256, status, owner_type, owner_id)
      VALUES ($1,$2,'local',$3,'Other.pdf','application/pdf',$4,repeat('0',64),'clean','template',$5)`,
    [foreignFile, foreignTenant, `t/${foreignTenant}/2026/03/${foreignFile}`, pdf.length, formId])
    expect((await get(`${path}/${foreignFile}`)).status).toBe(404)
    expect(await (await get(path)).json()).toEqual({ items: [file], nextCursor: null })
    const source = `${path}/${fileId}`
    expect(await (await get(source)).json()).toEqual({ ...file, inspection: {
      pages: [{ index: 0, widthPt: 595, heightPt: 842 }],
      fields: [{ name: 'ApplicantName', kind: 'text', readOnly: false, suggestedKey: 'name' }],
    } })
    const page = source + '/pages/0'
    const readSource = vi.spyOn(storage.driver, 'get')
    for (const attempt of [1, 2]) {
      const preview = await get(page)
      expect(preview.status).toBe(200)
      expect(preview.headers.get('cache-control')).toBe('no-store')
      expect(preview.headers.get('content-type')).toBe('image/png')
      expect(Buffer.from(await preview.arrayBuffer())).toEqual(png)
      expect(readSource).toHaveBeenCalledTimes(attempt)
      expect(rasterize).toHaveBeenNthCalledWith(attempt, expect.any(Uint8Array), { dpi: 120, pages: [1] }, {}, expect.any(AbortSignal))
    }
    await authority.query("UPDATE core.roles SET permissions = ARRAY['forms:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    expect((await get(page)).status).toBe(403)
    expect(readSource).toHaveBeenCalledTimes(2)
    expect(rasterize).toHaveBeenCalledTimes(2)
    await authority.query("UPDATE core.roles SET permissions = ARRAY['forms:read','documents:manage'] WHERE tenant_id = $1 AND id = $2",
      [tenantId, roleId])
    expect((await get(source + '/pages/1')).status).toBe(404)
    await authority.query("UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = 'pdf-chromium'", [tenantId])
    expect((await get(page)).status).toBe(503)
    await authority.query("UPDATE core.tenant_plugins SET enabled = true WHERE tenant_id = $1 AND plugin_id = 'pdf-chromium'", [tenantId])
    const other = newId('frm')
    await pool.query(`INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
      SELECT $3, tenant_id, workspace_id, 'Other form', 'other-form', 'draft', draft_schema, created_by
      FROM core.forms WHERE tenant_id = $1 AND id = $2`, [tenantId, formId, other])
    expect((await get(`/api/v1/forms/${other}/draft/pdf-sources/${fileId}`)).status).toBe(404)
    const templates = '/api/v1/document-templates'
    const requestTemplate = (method: 'POST' | 'PATCH' | 'DELETE', resource: string, value?: unknown, key?: string, tag?: string) =>
      app.fetch(new Request(publicUrl + resource, { method, ...(value === undefined ? {} : { body: JSON.stringify(value) }),
        headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken, 'content-type': 'application/json',
          ...(key && { 'idempotency-key': key }), ...(tag && { 'if-match': tag }) } }))
    const definition = { baseFileId: fileId, pages: [{ index: 0, widthPt: 595, heightPt: 842 }], placements: [],
      font: { family: 'sans', sizePt: 12, color: '#000000' }, acroForm: { mapping: { ApplicantName: { kind: 'field', key: 'name' } } } }
    const input = { kind: 'overlay', name: 'Application', formId, definition }
    expect((await get(templates + '?kind=overlay')).status).toBe(422)
    expect((await requestTemplate('POST', templates, { ...input, formId: null }, 'missing-form')).status).toBe(422)
    expect((await requestTemplate('POST', templates, { ...input, formId: other }, 'other-form')).status).toBe(404)
    expect((await requestTemplate('POST', templates, { ...input, definition: { ...definition, baseFileId: foreignFile } },
      'foreign-file')).status).toBe(404)
    const wrongPages = { ...input, definition: { ...definition, pages: [{ index: 0, widthPt: 596, heightPt: 842 }] } }
    expect((await requestTemplate('POST', templates, wrongPages, 'wrong-pages')).status).toBe(422)
    const wrongBinding = { ...input, definition: { ...definition, acroForm: { mapping: { Absent: { kind: 'field', key: 'name' } } } } }
    expect((await requestTemplate('POST', templates, wrongBinding, 'wrong-binding')).status).toBe(422)
    const published = await requestTemplate('POST', templates, input, 'template')
    expect(published.status).toBe(201)
    const firstTag = published.headers.get('etag') ?? expect.unreachable('Expected the published revision')
    const first = v.object({ id: v.string(), version: v.literal(1), kind: v.literal('overlay'), definition: v.unknown() }).parse(await published.json())
    expect(first.definition).toEqual(definition)
    expect(await (await requestTemplate('POST', templates, input, 'template')).json()).toMatchObject(first)
    expect(await (await get(templates)).json()).toEqual({ items: [], nextCursor: null })
    const overlayList = templates + '?kind=overlay&formId=' + formId
    expect(await (await get(overlayList)).json()).toEqual({ items: [
      { id: first.id, name: input.name, version: 1, formId, kind: 'overlay' },
    ], nextCursor: null })
    const templatePath = templates + '/' + first.id
    expect((await get(templatePath)).headers.get('etag')).toBe(firstTag)
    const update = { name: 'Updated application', definition }
    const updated = await requestTemplate('PATCH', templatePath, update, undefined, firstTag)
    expect(updated.status).toBe(200)
    expect(await updated.json()).toMatchObject({ version: 2, kind: 'overlay', name: update.name })
    expect((await requestTemplate('PATCH', templatePath, update, undefined, firstTag)).status).toBe(409)
    const secondTag = updated.headers.get('etag') ?? expect.unreachable('Expected the updated revision')
    const archived = await requestTemplate('DELETE', templatePath, undefined, undefined, secondTag)
    expect(archived.status).toBe(204)
    const archiveTag = archived.headers.get('etag') ?? expect.unreachable('Expected the archive revision')
    expect(await (await get(overlayList)).json()).toEqual({ items: [], nextCursor: null })
    expect((await requestTemplate('POST', templatePath + '/restore', {}, undefined, archiveTag)).status).toBe(200)
    const restored = await get(templatePath)
    const restoreTag = restored.headers.get('etag') ?? expect.unreachable('Expected the restored revision')
    await pool.query("UPDATE core.files SET status = 'quarantined' WHERE tenant_id = $1 AND id = $2", [tenantId, fileId])
    expect(await (await get(source)).json()).toMatchObject({ status: 'quarantined', inspection: null })
    expect((await get(page)).status).toBe(404)
    expect((await requestTemplate('PATCH', templatePath, update, undefined, restoreTag)).status).toBe(404)
    await pool.query("UPDATE core.files SET status = 'clean', sha256 = repeat('0',64) WHERE tenant_id = $1 AND id = $2", [tenantId, fileId])
    expect((await get(source)).status).toBe(404)
    expect((await get(page)).status).toBe(404)
    expect(rasterize).toHaveBeenCalledTimes(2)
    expect((await requestTemplate('PATCH', templatePath, update, undefined, restoreTag)).status).toBe(404)
    const versions = await pool.query('SELECT version FROM core.document_template_versions WHERE tenant_id = $1 AND template_id = $2 ORDER BY version',
      [tenantId, first.id])
    expect(versions).toEqual([{ version: 1 }, { version: 2 }])
  } finally { await core.stop(); await rm(directory, { recursive: true, force: true }) }
}
