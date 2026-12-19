import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import {
  createDocumentDraftPreviewRoute, createDocumentDraftTemplateOptionsRoute, createDocumentPdfElementsRoute, createDocumentSigningProvidersRoute,
  createDocumentReadRoutes, createDocumentRenderRoutes, createDocumentTemplateRoutes, createHttpApp, createLocalStorage,
  createPdfOverlaySourceRoutes, createPublishedTemplatePreviewRoute, createSessionAuthenticator, sessionCookies,
} from '@wrongform/server'
import { expect, test } from 'vitest'
import { fixturePdf } from './document-pdf-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const publicUrl = 'https://wrongform.test'
const roles = ['owner', 'admin', 'editor', 'reviewer', 'viewer'] as const
const templates = '/document-templates'
const identity = v.object({ id: v.string() })
const page = v.object({ items: v.array(identity) })
const sourceReceipt = v.object({ fileId: v.string() })
const overlay = { id: 'pdf-overlay', package: '@wrongform/plugin-pdf-overlay', version: '0.1.0', trust: 'core' } as const
const sourcePdf = fixturePdf(1)
const uploadHeaders = { 'Content-Type': 'application/pdf', 'X-WF-Filename': 'Fixture.pdf', 'Idempotency-Key': 'draft-source' }
const pdf = Uint8Array.from(Buffer.from('%PDF-1.7\nSynthetic fixture\n%%EOF\n'))
const png = Uint8Array.from(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64'))
const sha256 = createHash('sha256').update(pdf).digest('hex')

function revision(response: Response) {
  return { 'If-Match': response.headers.get('etag') ?? expect.unreachable('Expected the current revision') }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('separates PDF template editing from authorized document generation for every default role', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-document-roles-'))
  try {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const database = identityDatabase(pool, ['plugins'])
      const masterKey = Buffer.alloc(32, 184)
      const deploy = fileURLToPath(new URL('../../../deploy/', import.meta.url))
      const kernel = await createWrongformKernel({ directory: deploy, database, installationPool: pool, plugins: [overlay],
        corePackages: new Map([[overlay.id, overlay.package]]), hookLogger: { warn() {}, error() {} } })
      try {
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
        const sessions = createIdentitySessions(database, { masterKey })
        const storage = { name: 'local', driver: createLocalStorage(directory) }
        await pool.query(`INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status,candidate_digest)
          VALUES ('pdf-chromium','0.1.0','core','{}','installed','fixture-renderer'), ('pdf-designer','0.1.0','core','{}','installed','fixture-layout')`)
        kernel.registries.pdfRenderers.registerForReload('pdf-chromium', { name: 'chromium', configSchema: v.strictObject({}),
          render: async () => pdf, rasterize: async () => [{ page: 1, widthPt: 595, heightPt: 842, png }] })
        kernel.registries.pdfElements.registerForReload('pdf-chromium', { name: 'note', label: { en: 'Note' }, icon: 'file',
          defaultProps: {}, propsSchema: v.strictObject({}), render: () => '<p>Note</p>' })
        kernel.registries.signingProviders.registerForReload('pdf-chromium', { name: 'fixture', configSchema: v.strictObject({}), sign: async () => pdf })
        kernel.registries.pdfLayouts.registerForReload('pdf-designer', { name: 'designed', definitionSchema: v.strictObject({ text: v.string() }),
          validatePublication: value => v.strictObject({ text: v.string() }).parse(value).text !== 'Invalid fixture',
          plan: () => ({ publishedFileIds: [], tenantLogo: false, verification: false }),
          render: () => ({ html: '<p>Fixture</p>', paper: 'A4', orientation: 'portrait',
            marginsMm: { top: 10, bottom: 10, left: 10, right: 10 }, assets: {} }) })
        const active = { ...kernel, isCurrentPlugin: (id: string, candidate: string | null) =>
          (id === 'pdf-chromium' && candidate === 'fixture-renderer') || (id === 'pdf-designer' && candidate === 'fixture-layout')
          || kernel.isCurrentPlugin?.(id, candidate) === true }
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          rateLimiter: createRateLimiter(database, { secret: masterKey }),
          routes: [
            ...createDocumentTemplateRoutes(active, storage), createPublishedTemplatePreviewRoute(active, storage),
            createDocumentDraftPreviewRoute(active, storage), createDocumentPdfElementsRoute(active), createDocumentSigningProvidersRoute(active),
            createDocumentDraftTemplateOptionsRoute(active), ...createPdfOverlaySourceRoutes({ kernel: active, storage, scanFiles: false }),
            ...createDocumentRenderRoutes({ kernel: active, storageAvailable: true }),
            ...createDocumentReadRoutes({ kernel: active, storage, masterKey, publicUrl }),
          ],
        })
        await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('document-fixture','Document fixture','{}')")

        async function signIn(userId: string, tenantId: string) {
          const session = await sessions.issue(userId, { mfaSatisfied: false })
          await sessions.switchTenant(session, tenantId)
          const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
          return async (path: string, status: number, method = 'GET', body?: object, headers?: Record<string, string>) => {
            const response = await app.fetch(new Request(publicUrl + '/api/v1' + path, { method,
              headers: { cookie, 'X-WF-CSRF': session.csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...headers },
              ...(body && { body: body instanceof Uint8Array ? new Uint8Array(body) : JSON.stringify(body) }),
            }))
            expect(response.status, method + ' ' + path).toBe(status)
            return response
          }
        }

        async function seedOrganization(slug: string, verifyCode: string) {
          const tenantId = newId('tnt')
          await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,'document-fixture','active')", [tenantId, slug])
          await pool.query(`INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled)
            VALUES ($1,'pdf-chromium',true),($1,'pdf-designer',true),($1,'pdf-overlay',true)`,
            [tenantId])
          const users = []
          for (const key of roles) {
            const id = newId('usr')
            const roleId = newId('rol')
            await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [id, key, `${key}@${slug}.example.test`])
            await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
              [roleId, tenantId, key, systemRolePermissions[key]])
            await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
              [newId('mem'), tenantId, id, roleId])
            users.push({ key, request: await signIn(id, tenantId), id })
          }
          const owner = users.find(user => user.key === 'owner') ?? expect.unreachable('Expected the owner')
          const workspaceId = newId('ws')
          const formId = newId('frm')
          const versionId = newId('fv')
          const submissionId = newId('sub')
          const schema = emptySchema('en')
          await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Documents')", [workspaceId, tenantId])
          await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,title,slug,status,draft_schema,created_by)
            VALUES ($1,$2,$3,'Fixture form','documents','draft',$4::jsonb,$5)`, [formId, tenantId, workspaceId, schema, owner.id])
          await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
            VALUES ($1,$2,$3,1,$4::jsonb,'current','{}',0,$5)`, [versionId, tenantId, formId, schema, owner.id])
          await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2",
            [tenantId, formId, versionId])
          await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta)
            VALUES ($1,$2,$3,$4,1,'{}','{}')`, [submissionId, tenantId, formId, versionId])
          const draft = { name: slug + ' layout', formId, definition: { text: slug } }
          const template = await owner.request(templates, 201, 'POST', draft)
          const { id: templateId } = identity.parse(await template.json())
          const draftPath = '/forms/' + formId + '/draft'
          const sources = draftPath + '/pdf-sources'
          const upload = await owner.request(sources, 201, 'POST', sourcePdf, { ...uploadHeaders, 'Idempotency-Key': 'initial-source' })
          const { fileId: overlayFile } = sourceReceipt.parse(await upload.json())
          const overlayTemplate = await owner.request(templates, 201, 'POST', { kind: 'overlay', name: 'Overlay', formId,
            definition: { baseFileId: overlayFile, pages: [{ index: 0, widthPt: 595, heightPt: 842 }], placements: [],
              font: { family: 'sans', sizePt: 12, color: '#000000' } } })
          const { id: overlayTemplateId } = identity.parse(await overlayTemplate.json())
          const fileId = newId('fil')
          const documentId = newId('doc')
          const storageKey = `t/${tenantId}/2026/01/${fileId}`
          await storage.driver.put(storageKey, new Response(pdf).body ?? expect.unreachable(), { size: pdf.length, mime: 'application/pdf' })
          await pool.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id)
            VALUES ($1,$2,'local',$3,'response.pdf','application/pdf',$4,$5,'clean','document',$6)`,
          [fileId, tenantId, storageKey, pdf.length, sha256, documentId])
          await pool.query(`INSERT INTO core.documents (id,tenant_id,submission_id,template_id,template_version,file_id,sha256,verify_code)
            VALUES ($1,$2,$3,$4,1,$5,$6,$7)`, [documentId, tenantId, submissionId, templateId, fileId, sha256, verifyCode])
          const documents = '/submissions/' + submissionId + '/documents'
          const job = identity.parse(await (await owner.request(documents, 202, 'POST', { templateId })).json())
          return { users, owner, draft, templateId, draftPath, sources, overlayFile, overlayTemplateId,
            tag: revision(template), submissionId, document: '/documents/' + documentId,
            documents, job: '/document-jobs/' + job.id }
        }

        const north = await seedOrganization('north-documents', '1ABCDEFGHJ')
        const south = await seedOrganization('south-documents', '2ABCDEFGHJ')
        for (const [current, other] of [[north, south], [south, north]] as const) {
          const currentTemplate = templates + '/' + current.templateId
          const otherTemplate = templates + '/' + other.templateId
          const preview = { sampleValues: {} }
          for (const { key, request } of current.users) {
            const revokes = key === 'owner' || key === 'admin'
            const designs = revokes || key === 'editor'
            const generates = revokes || key === 'reviewer'
            const draftPreviewPath = current.draftPath + '/print-preview'
            const saved = await request(draftPreviewPath, 200, 'POST', { rev: 0 })
            expect(await saved.json()).toMatchObject({ rev: 0, pages: [{ page: 1, png: Buffer.from(png).toString('base64') }] })
            await request(draftPreviewPath, designs ? 200 : 403, 'POST', { rev: 0, definition: current.draft.definition })
            await request(other.draftPath + '/print-preview', 404, 'POST', { rev: 0 })
            const options = await request(current.draftPath + '/print-templates', 200)
            const optionIds = page.parse(await options.json()).items.map(item => item.id)
            expect(optionIds).toContain(current.templateId)
            expect(optionIds.includes(current.overlayTemplateId)).toBe(designs)
            await request(other.draftPath + '/print-templates', 404)
            const elements = await request(current.draftPath + '/pdf-elements', designs ? 200 : 403)
            if (designs) expect(await elements.json()).toMatchObject({ items: [{ name: 'pdf-chromium/note' }] })
            await request(other.draftPath + '/pdf-elements', 404)
            const signing = await request(current.draftPath + '/signing-providers', designs ? 200 : 403)
            if (designs) expect(await signing.json()).toEqual({ items: ['pdf-chromium/fixture'] })
            await request(other.draftPath + '/signing-providers', 404)
            const knownSource = current.sources + '/' + current.overlayFile
            const sourceList = await request(current.sources, designs ? 200 : 403)
            const uploaded = await request(current.sources, designs ? 201 : 403, 'POST', sourcePdf, uploadHeaders)
            const inspection = await request(knownSource, designs ? 200 : 403)
            const image = await request(knownSource + '/pages/0', designs ? 200 : 403)
            if (designs) {
              expect(await sourceList.json()).toMatchObject({ items: expect.arrayContaining([{ fileId: current.overlayFile,
                name: 'Fixture.pdf', mime: 'application/pdf', size: sourcePdf.length, status: 'clean' }]) })
              expect(sourceReceipt.parse(await uploaded.json()).fileId).not.toBe(current.overlayFile)
              expect(await inspection.json()).toMatchObject({ inspection: { pages: [{ index: 0, widthPt: 595, heightPt: 842 }] } })
              expect(image.headers.get('cache-control')).toBe('no-store')
              expect(new Uint8Array(await image.arrayBuffer())).toEqual(png)
              await request(current.sources + '/' + other.overlayFile, 404)
            }
            await request(other.sources, 404)
            await request(other.sources, 404, 'POST', sourcePdf, uploadHeaders)
            await request(other.sources + '/' + other.overlayFile, 404)
            await request(`${other.sources}/${other.overlayFile}/pages/0`, 404)
            const list = await request(templates, designs ? 200 : 403)
            await request(currentTemplate, designs ? 200 : 403)
            await request(otherTemplate, 404)
            await request(otherTemplate + '/preview', 404, 'POST', preview)
            await request(other.documents, 404, 'POST', { templateId: other.templateId })
            await request(other.document + '/regenerate', 404, 'POST', {})
            await request(other.document + '/preview', 404)
            await request(other.document + '/revoke', 404, 'POST', { reason: 'duplicate' })
            await request(other.job, 404)
            const design = await request(templates, designs ? 201 : 403, 'POST', { ...current.draft, name: key + ' layout' })
            const sample = await request(currentTemplate + '/preview', designs ? 200 : 403, 'POST', preview)
            const response = await request(currentTemplate + '/preview', revokes ? 200 : 403, 'POST', { submissionId: current.submissionId })
            if (revokes) expect(new Uint8Array(await response.arrayBuffer())).toEqual(pdf)
            if (designs) {
              expect(page.parse(await list.json()).items.map(item => item.id)).toContain(current.templateId)
              expect(new Uint8Array(await sample.arrayBuffer())).toEqual(pdf)
              const path = templates + '/' + identity.parse(await design.json()).id
              const invalid = { name: 'Invalid layout', definition: { text: 'Invalid fixture' } }
              const refused = await request(templates, 422, 'POST', { ...current.draft, ...invalid })
              expect(await refused.json()).toMatchObject({ code: 'validation.document_template' })
              await request(path, 422, 'PATCH', invalid, revision(design))
              const updated = await request(path, 200, 'PATCH', { name: 'Updated layout', definition: { text: 'Version 2' } }, revision(design))
              expect(await updated.json()).toMatchObject({ version: 2, definition: { text: 'Version 2' } })
              const archived = await request(path, 204, 'DELETE', undefined, revision(updated))
              const restored = await request(path + '/restore', 200, 'POST', undefined, revision(archived))
              expect(await restored.json()).toMatchObject({ version: 2, name: 'Updated layout' })
            } else {
              await request(currentTemplate, 403, 'PATCH', { name: 'Denied layout', definition: current.draft.definition }, current.tag)
              await request(currentTemplate, 403, 'DELETE', undefined, current.tag)
              await request(currentTemplate + '/restore', 403, 'POST', undefined, current.tag)
            }
            const storedPreview = await request(current.document + '/preview', generates ? 200 : 403)
            const queued = await request(current.documents, generates ? 202 : 403, 'POST', { templateId: current.templateId })
            const regenerated = await request(current.document + '/regenerate', generates ? 202 : 403, 'POST', {})
            await request(current.job, key === 'owner' ? 200 : 404)
            if (generates) {
              expect(await storedPreview.json()).toMatchObject({ pages: [{ page: 1, png: Buffer.from(png).toString('base64') }] })
              for (const result of [queued, regenerated]) {
                const { id } = identity.parse(await result.json())
                const job = '/document-jobs/' + id
                expect(await (await request(job, 200)).json()).toEqual({ id, status: 'queued' })
                if (key !== 'owner') await current.owner.request(job, 404)
              }
            }
            if (!revokes) await request(current.document + '/revoke', 403, 'POST', { reason: 'duplicate' })
          }
          for (const user of current.users.filter(user => user.key === 'owner' || user.key === 'admin')) {
            expect(await (await user.request(current.document + '/revoke', 200, 'POST', { reason: 'duplicate' })).json())
              .toMatchObject({ revokedAt: expect.any(String) })
            await user.request(current.document + '/preview', 404)
          }
        }
      } finally { await kernel.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 35_000)
