import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import {
  createDocumentDraftPreviewRoute, createDocumentDraftTemplateOptionsRoute, createDocumentReadRoutes, createDocumentRenderJob, createDocumentRenderRoutes,
  createDocumentVerifyRoutes, createHttpApp, createLocalStorage, createPublishedTemplatePreviewRoute, createTenantAuthenticator,
} from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const pdf = Buffer.from('%PDF-1.7\n' +
  '1 0 obj\n<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R] >> >>\nendobj\n' +
  '2 0 obj\n<< /Type /Pages /Count 1 /Kids [3 0 R] >>\nendobj\n' +
  '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Annots [4 0 R] >>\nendobj\n' +
  '4 0 obj\n<< /Type /Annot /Subtype /Widget /FT /Tx /T (ApplicantName) /Rect [25 120 255 144] /P 3 0 R >>\nendobj\n' +
  'trailer\n<< /Root 1 0 R /Size 5 >>\n%%EOF\n')

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('renders a frozen overlay version from private source bytes without a Chromium provider',
  { timeout: 20_000 }, async () => {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const masterKey = Buffer.alloc(32, 63)
      const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
      const folder = await mkdtemp(join(tmpdir(), 'wf-overlay-render-'))
      const deploy = fileURLToPath(new URL('../../../deploy/', import.meta.url))
      const plugins = [
        { id: 'pdf-overlay', package: '@wrongform/plugin-pdf-overlay', version: '0.1.0', trust: 'core' },
        { id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.33.0', trust: 'core' },
      ] as const
      const realKernel = await createWrongformKernel({ directory: deploy, database, installationPool: pool, plugins,
        corePackages: new Map(plugins.map(({ id, package: name }) => [id, name])), hookLogger: { warn() {}, error() {} },
      })
      const kernel = { ...realKernel, isCurrentPlugin: (id: string, digest: string | null) =>
        id === 'pdf-chromium' ? digest === 'overlay-preview-raster' : realKernel.isCurrentPlugin?.(id, digest) === true }
      try {
        for (const { id } of plugins) expect(kernel.plugins.status(id)).toEqual({ state: 'ready' })
        await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'pdf-overlay',true), ($1,'core-fields',true)", [tenantId])
        await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read','documents:read','documents:generate'] WHERE tenant_id = $1 AND id = $2",
          [tenantId, roleId])

        const version = newId('fv')
        const submission = newId('sub')
        const base = emptySchema('tr')
        const template = newId('dt')
        const schema = { ...base, print: { ...base.print, defaultTemplateId: template }, pages: [{ id: 'pg_01', children: ['nd_01', 'nd_02'] }], nodes: {
          nd_01: { id: 'nd_01', kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, key: 'name', layout: { span: 12 } },
          nd_02: { id: 'nd_02', kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, key: 'secret', sensitive: true, layout: { span: 12 } },
        } }
        await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
          VALUES ($1,$2,$3,1,$4,'overlay-source','{"core-fields":"0.33.0"}',0,'fixture')`, [version, tenantId, formId, schema])
        await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta)
          VALUES ($1,$2,$3,$4,1,$5,'{"locale":"tr"}')`, [submission, tenantId, formId, version, { name: 'Gökçe Başvuru', secret: 'GİZLİ_TEST' }])
        const fileId = newId('fil')
        const key = `t/${tenantId}/2026/03/${fileId}`
        const storage = { name: 'local', driver: createLocalStorage(folder) }
        await storage.driver.put(key, new Response(pdf).body ?? expect.unreachable(), { size: pdf.length, mime: 'application/pdf' })
        await pool.query(`INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, sha256, status, owner_type, owner_id)
          VALUES ($1,$2,'local',$3,'Application.pdf','application/pdf',$4,$5,'clean','template',$6)`,
        [fileId, tenantId, key, pdf.length, createHash('sha256').update(pdf).digest('hex'), formId])

        const definition = { baseFileId: fileId, pages: [{ index: 0, widthPt: 595, heightPt: 842 }],
          font: { family: 'sans', sizePt: 12, color: '#000000' },
          acroForm: { mapping: { ApplicantName: { kind: 'field', key: 'name' } } },
          placements: [
            { id: 'qr', page: 0, rect: { xPt: 410, yPt: 220, widthPt: 80, heightPt: 80 }, binding: { kind: 'qr', content: 'verify' }, align: 'center', fit: 'shrink' },
            { id: 'hidden', page: 0, rect: { xPt: 25, yPt: 180, widthPt: 210, heightPt: 25 }, binding: { kind: 'field', key: 'secret' }, align: 'left', fit: 'shrink' },
          ],
        }
        await pool.transaction(async tx => {
          await tx.query(`INSERT INTO core.document_templates (id, tenant_id, form_id, name, kind, current_version)
            VALUES ($1,$2,$3,'Application','overlay',1)`, [template, tenantId, formId])
          await tx.query('INSERT INTO core.document_template_versions (tenant_id, template_id, version, definition) VALUES ($1,$2,1,$3)',
            [tenantId, template, definition])
        })

        const publicUrl = 'https://overlay-documents.example.test'
        const sessions = createIdentitySessions(database, { masterKey })
        const authorization = kernel.authorization ?? expect.unreachable('Expected authorization')
        const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, publicUrl, authenticate: createTenantAuthenticator({ database, sessions,
            resolvePermissions: authorization.resolvePermissions }) },
          rateLimiter: createRateLimiter(database, { secret: masterKey }),
          routes: [...createDocumentRenderRoutes({ kernel, storageAvailable: true }), ...createDocumentVerifyRoutes(database),
            ...createDocumentReadRoutes({ kernel, storage, masterKey, publicUrl }),
            createDocumentDraftPreviewRoute(kernel, storage), createDocumentDraftTemplateOptionsRoute(kernel),
            createPublishedTemplatePreviewRoute(kernel, storage)],
        })
        async function queue(idempotencyKey: string) {
          const response = await app.fetch(new Request(publicUrl + `/api/v1/submissions/${submission}/documents`, {
            method: 'POST', headers: { cookie, origin: publicUrl, 'content-type': 'application/json', 'x-wf-csrf': csrfToken,
              'idempotency-key': idempotencyKey }, body: JSON.stringify({}),
          }))
          expect(response.status).toBe(202)
          return v.object({ id: v.string() }).parse(await response.json()).id
        }
        const previewPath = `/api/v1/document-templates/${template}/preview`
        const documentOptions = `/api/v1/forms/${formId}/draft/print-templates`
        const draftPreviewPath = `/api/v1/forms/${formId}/draft/print-preview`
        const get = (path: string) => app.fetch(new Request(publicUrl + path, { headers: { cookie } }))
        const preview = (path: string, input: unknown) => app.fetch(new Request(publicUrl + path, {
          method: 'POST', headers: { cookie, origin: publicUrl, 'content-type': 'application/json', 'x-wf-csrf': csrfToken },
          body: JSON.stringify(input),
        }))
        await pool.query('UPDATE core.forms SET draft_schema = $3 WHERE tenant_id = $1 AND id = $2',
          [tenantId, formId, { ...schema, print: { ...schema.print, defaultTemplateId: template } }])
        await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'forms:read') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        expect(await (await get(documentOptions)).json()).toEqual({ items: [], nextCursor: null })
        expect((await preview(previewPath, { submissionId: submission })).status).toBe(403)
        expect((await preview(draftPreviewPath, { rev: 0 })).status).toBe(403)
        await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'documents:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        expect(await (await get(documentOptions)).json()).toEqual({ items: [{ id: template, name: 'Application' }], nextCursor: null })
        expect((await preview(previewPath, { formId: newId('frm'), submissionId: submission })).status).toBe(404)
        for (const [input, expected] of [
          [{ submissionId: submission }, 'Gökçe Başvuru'],
          [{ sampleValues: { name: 'Örnek başvuru' } }, 'Örnek başvuru'],
        ] as const) {
          const proof = await preview(previewPath, input)
          expect(proof.status).toBe(200)
          expect(proof.headers.get('cache-control')).toBe('no-store')
          expect(proof.headers.get('content-type')).toBe('application/pdf')
          const bytes = Buffer.from(await proof.arrayBuffer())
          expect(execFileSync('pdftotext', ['-layout', '-', '-'], { input: bytes, encoding: 'utf8' })).toContain(expected)
        }
        expect(await pool.query('SELECT id FROM core.documents WHERE tenant_id = $1', [tenantId])).toEqual([])
        expect(await pool.query('SELECT id FROM core.document_render_jobs WHERE tenant_id = $1', [tenantId])).toEqual([])
        const collection = `/api/v1/submissions/${submission}/documents`
        expect(await (await get(collection)).json()).toMatchObject({ generationAvailable: true })
        await pool.query("UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = 'pdf-overlay'", [tenantId])
        expect(await (await get(collection)).json()).toMatchObject({ generationAvailable: false })
        await pool.query("UPDATE core.tenant_plugins SET enabled = true WHERE tenant_id = $1 AND plugin_id = 'pdf-overlay'", [tenantId])
        await pool.query("UPDATE core.roles SET permissions = array_remove(permissions, 'documents:generate') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        expect(await (await get(collection)).json()).toMatchObject({ generationAvailable: false })
        await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'documents:generate') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        const original = await queue('overlay-original')
        await pool.query('INSERT INTO core.document_template_versions (tenant_id, template_id, version, definition) VALUES ($1,$2,2,$3)',
          [tenantId, template, { ...definition, acroForm: { mapping: {} }, placements: [] }])
        await pool.query('UPDATE core.document_templates SET current_version = 2 WHERE tenant_id = $1 AND id = $2', [tenantId, template])
        const job = createDocumentRenderJob({ database, kernel, storage, publicUrl })
        await job.handle({ tenantId, documentId: original }, new AbortController().signal)
        const [row] = await pool.query(`SELECT d.template_version AS version, d.verify_code AS code, f.sha256, f.storage_key AS key
          FROM core.documents d JOIN core.files f ON f.tenant_id = d.tenant_id AND f.id = d.file_id
          WHERE d.tenant_id = $1 AND d.id = $2`, [tenantId, original])
        const result = v.strictObject({ version: v.literal(1), code: v.string(), sha256: v.string(), key: v.string() }).parse(row)
        const bytes = Buffer.from(await new Response(await storage.driver.get(result.key)).arrayBuffer())
        const text = execFileSync('pdftotext', ['-layout', '-', '-'], { input: bytes, encoding: 'utf8' })
        expect(text).toContain('Gökçe Başvuru')
        expect(text).not.toContain('GİZLİ_TEST')
        const raster = execFileSync('pdftoppm', ['-f', '1', '-l', '1', '-singlefile', '-gray', '-r', '72', '-'], { input: bytes })
        const header = 'P5\n595 842\n255\n'
        expect(raster.subarray(0, header.length).toString('ascii')).toBe(header)
        const pixels = raster.subarray(header.length)
        let qrPixels = 0
        for (let y = 542; y < 622; y += 1) {
          const row = pixels.subarray(y * 595 + 410, y * 595 + 490)
          qrPixels += row.filter(pixel => pixel < 96).length
        }
        expect(qrPixels).toBeGreaterThan(500)
        expect(result.sha256).toBe(createHash('sha256').update(bytes).digest('hex'))
        const proof = await app.fetch(new Request(publicUrl + '/api/public/v1/verify/' + result.code))
        expect(await proof.json()).toMatchObject({ sha256: result.sha256, submissionNumber: 1, status: 'valid' })
        expect(Buffer.from(await new Response(await storage.driver.get(key)).arrayBuffer())).toEqual(pdf)

        await pool.query("UPDATE core.document_templates SET current_version = 1 WHERE tenant_id = $1 AND id = $2", [tenantId, template])
        await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
          VALUES ('pdf-chromium','0.1.0','core','{}','installed','overlay-preview-raster')`)
        await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'pdf-chromium',true)", [tenantId])
        const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64')
        let expectedPreview = 'Taslak başvuru'
        kernel.registries.pdfRenderers.registerForReload('pdf-chromium', {
          name: 'chromium', configSchema: v.strictObject({}), async render() { return expect.unreachable('Expected direct binary PDF generation') },
          async rasterize(bytes) {
            const text = execFileSync('pdftotext', ['-layout', '-', '-'], { input: bytes, encoding: 'utf8' })
            expect(text).toContain(expectedPreview)
            return [{ page: 1, widthPt: 595, heightPt: 842, png }]
          },
        })
        const draftProof = await preview(draftPreviewPath, { rev: 0, sampleValues: { name: 'Taslak başvuru' } })
        expect(draftProof.status).toBe(200)
        expect(await draftProof.json()).toMatchObject({ rev: 0, pages: [{ page: 1, png: png.toString('base64') }] })
        const script = newId('tsc')
        const archived = 'export default () => "Yayımlanmış düzen"'
        const newer = 'export default () => "Yeni düzen"'
        const hash = (source: string) => createHash('sha256').update(source).digest('hex')
        await pool.query(`
          INSERT INTO core.tenant_scripts (id, tenant_id, kind, name, created_by)
          SELECT $1, tenant_id, 'function', 'print_title', created_by FROM core.forms WHERE tenant_id = $2 AND id = $3
        `, [script, tenantId, formId])
        await pool.query(`
          INSERT INTO core.tenant_script_versions (tenant_id, script_id, version, source, source_hash, created_by)
          SELECT tenant_id, id, 1, $3, $4, created_by FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2
          UNION ALL
          SELECT tenant_id, id, 2, $5, $6, created_by FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2
        `, [tenantId, script, archived, hash(archived), newer, hash(newer)])
        await pool.query("UPDATE core.tenant_scripts SET status = 'active', active_version = 2 WHERE tenant_id = $1 AND id = $2", [tenantId, script])
        const lock = (sourceHash: string) => pool.query('UPDATE core.form_versions SET script_lock = $3::jsonb WHERE tenant_id = $1 AND id = $2',
          [tenantId, version, { 'tenant.print_title': { id: script, version: 1, sourceHash } }])
        await lock(hash(archived))
        const prepared = { ...definition, acroForm: { mapping: {} }, placements: [{ id: 'preview-expression', page: 0,
          rect: { xPt: 25, yPt: 300, widthPt: 300, heightPt: 30 }, binding: { kind: 'expr', expr: 'tenant.print_title()' },
          align: 'left', fit: 'shrink',
        }] }
        expectedPreview = 'Yayımlanmış düzen'
        expect((await preview(draftPreviewPath, { rev: 0, layout: 'overlay' })).status).toBe(422)
        const inline = { rev: 0, layout: 'overlay', definition: prepared }
        expect((await preview(draftPreviewPath, { ...inline, definition: { ...prepared, baseFileId: newId('fil') } })).status).toBe(404)
        expect((await preview(draftPreviewPath, { ...inline,
          definition: { ...prepared, pages: [{ index: 0, widthPt: 590, heightPt: 842 }] },
        })).status).toBe(422)
        expect((await preview(draftPreviewPath, { ...inline, submissionId: submission, sampleValues: {} })).status).toBe(422)
        const inlineProof = await preview(draftPreviewPath, { ...inline, submissionId: submission })
        expect(inlineProof.status).toBe(200)
        expect(await inlineProof.json()).toMatchObject({ rev: 0, pages: [{ page: 1, png: png.toString('base64') }] })
        await lock('a'.repeat(64))
        expect((await preview(draftPreviewPath, { ...inline, submissionId: submission })).status).toBe(503)
        await lock(hash(archived))
        expect(await pool.query('SELECT version FROM core.document_template_versions WHERE tenant_id = $1 AND template_id = $2 ORDER BY version',
          [tenantId, template])).toEqual([{ version: 1 }, { version: 2 }])

        expect(await pool.query('SELECT id FROM core.documents WHERE tenant_id = $1', [tenantId])).toEqual([{ id: original }])
        const changed = await queue('overlay-changed')
        await pool.query("UPDATE core.files SET sha256 = repeat('0',64) WHERE tenant_id = $1 AND id = $2", [tenantId, fileId])
        await job.handle({ tenantId, documentId: changed }, new AbortController().signal)
        expect(await pool.query('SELECT status FROM core.document_render_jobs WHERE tenant_id = $1 AND id = $2', [tenantId, changed]))
          .toEqual([{ status: 'failed' }])
      } finally { await kernel.stop(); await rm(folder, { recursive: true, force: true }) }
    })
  })
