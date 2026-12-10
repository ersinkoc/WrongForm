import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import {
  createCustomDomainRouter, createDocumentVerifyRoutes, createFileAccessRoutes, createHttpApp, createLocalStorage, createPluginAssets,
  createRespondentMediaRoute, createRespondentReceiptDocumentRoutes, identifyAccessLink, loadBrowserAssets, loadRuntimeSpa, startRespondentSession,
} from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://forms.example.test'
const streamMedia = { 'X-WF-Media-Transport': 'stream' }
const readyReceipt = v.object({ status: v.literal('ready'), url: v.string() })
const mediaGrant = v.object({ url: v.string(), expiresAt: v.iso.datetime() })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')(
  'separates receipt PDFs, media and document verification across organizations', { timeout: 30_000 }, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-respondent-artifacts-'))
    try {
      await withTestDatabase(async ({ pool }) => {
        await runCoreMigrations(pool)
        const masterKey = Buffer.alloc(32, 205)
        const database = identityDatabase(pool, ['outbox', 'tenancy'])
        const storage = { name: 'local', driver: createLocalStorage(directory) }
        const schema = emptySchema('en')
        await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('artifacts','Artifacts','{}')")
        await pool.query('INSERT INTO core.installation_settings (public_url) VALUES ($1)', [origin])

        async function seed(slug: string, verifyCode: string, image: Buffer, transport: 'header' | 'query') {
          const [tenantId, workspaceId, formId, versionId, nextVersion, responseId, template, documentId, pdfId, mediaId] =
            [newId('tnt'), newId('ws'), newId('frm'), newId('fv'), newId('fv'), newId('sub'), newId('dt'), newId('doc'), newId('fil'), newId('fil')]
          const hostname = slug + '.example.test'
          await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,'artifacts','active')", [tenantId, slug])
          await pool.query('INSERT INTO core.tenant_domains (id,tenant_id,hostname,verification_token_hash,verified_at) VALUES ($1,$2,$3,$4,now())',
            [newId('dom'), tenantId, hostname, '0'.repeat(64)])
          await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Artifacts')", [workspaceId, tenantId])
          await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by,current_version_id)
            VALUES ($1,$2,$3,'artifacts','Artifacts','published',$4,'fixture',$5)`, [formId, tenantId, workspaceId, schema, versionId])
          await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
            VALUES ($1,$2,$3,1,$4,'first','{}',0,'fixture'), ($5,$2,$3,2,$4,'second','{}',0,'fixture')`,
          [versionId, tenantId, formId, schema, nextVersion])
          const location = await identifyAccessLink(database, { tenantSlug: slug, slug: 'artifacts' })
            ?? expect.unreachable('Expected the published form link')
          const start = async (version: string) => {
            const result = await startRespondentSession({ database, location, expectedVersionId: version, now: new Date(),
              requestedLocale: null, acceptLanguage: null })
            if (result.kind !== 'started') return expect.unreachable('Expected a started respondent session')
            return { id: result.session.id, token: result.token }
          }
          const respondent = await start(versionId)
          const peer = await start(versionId)
          await pool.query('UPDATE core.forms SET current_version_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, nextVersion])
          const newer = await start(nextVersion)
          await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,values,meta,session_id,link_id)
            VALUES ($1,$2,$3,$4,1,'{}','{}',$5,$6)`, [responseId, tenantId, formId, versionId, respondent.id, location.linkId])
          await pool.transaction(async tx => {
            await tx.query(`INSERT INTO core.document_templates (id,tenant_id,form_id,name,kind,current_version)
              VALUES ($1,$2,$3,'Receipt','auto',1)`, [template, tenantId, formId])
            await tx.query("INSERT INTO core.document_template_versions (tenant_id,template_id,version,definition) VALUES ($1,$2,1,'{}')",
              [tenantId, template])
          })
          const pdf = Buffer.from('%PDF-1.7\nSynthetic receipt for ' + slug + '\n%%EOF\n')
          const put = async (fileId: string, bytes: Buffer, name: string, mime: string, kind: 'document' | 'form_media' | 'theme', ownerId: string) => {
            const key = `t/${tenantId}/2026/12/${fileId}`
            const digest = createHash('sha256').update(bytes).digest('hex')
            await storage.driver.put(key, new Blob([new Uint8Array(bytes)]).stream(), { size: bytes.length, mime })
            await pool.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id,media_workspace_id)
              VALUES ($1,$2,'local',$3,$4,$5,$6,$7,'clean',$8,$9,CASE WHEN $8 = 'form_media' THEN $9 END)`, [fileId, tenantId, key, name, mime, bytes.length, digest, kind, ownerId])
            return digest
          }
          const pdfDigest = await put(pdfId, pdf, 'receipt.pdf', 'application/pdf', 'document', documentId)
          await put(mediaId, image, 'published.png', 'image/png', 'form_media', workspaceId)
          const themeId = newId('thm')
          const logoId = newId('fil')
          await pool.query("INSERT INTO core.themes (id,tenant_id,name,tokens) VALUES ($1,$2,'Verification theme','{}')", [themeId, tenantId])
          await put(logoId, image, 'verification.png', 'image/png', 'theme', themeId)
          await pool.query('UPDATE core.themes SET logo_file_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, themeId, logoId])
          await pool.query('UPDATE core.forms SET theme_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, themeId])
          await pool.query('INSERT INTO core.form_version_media (tenant_id,form_id,version_id,file_id) VALUES ($1,$2,$3,$4)',
            [tenantId, formId, versionId, mediaId])
          await pool.query(`INSERT INTO core.documents (id,tenant_id,submission_id,template_id,template_version,file_id,sha256,verify_code)
            VALUES ($1,$2,$3,$4,1,$5,$6,$7)`, [documentId, tenantId, responseId, template, pdfId, pdfDigest, verifyCode])
          await pool.query(`INSERT INTO core.document_render_jobs (id,tenant_id,submission_id,workspace_id,revision,template_id,template_version,
            file_id,requested_by,requested_by_kind,locale,status,requested_at,completed_at,receipt_public)
            VALUES ($1,$2,$3,$4,'1',$5,1,$6,$7,'respondent','en','ready',now(),now(),true)`,
          [documentId, tenantId, responseId, workspaceId, template, pdfId, respondent.id])
          return { tenantId, slug, origin: 'https://' + hostname, respondent, peer, newer, mediaId, image, responseId, documentId,
            pdf, pdfDigest, themeId, verifyCode, transport }
        }

        const first = await seed('first', '1ABCDEFGHJ', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64'), 'header')
        const second = await seed('second', '2ABCDEFGHJ', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mNgAAAAAgABSM8CqAAAAABJRU5ErkJggg==', 'base64'), 'query')
        const kernel = await createWrongformKernel({ directory, database, plugins: [], hookLogger: { warn() {}, error() {} } })
        try {
          const context = { database, kernel, storage, masterKey, publicUrl: origin }
          const shared = await loadBrowserAssets(fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)))
          const assets = createPluginAssets({ kernel, sharedModules: shared.modules, sharedIntegrity: shared.integrity })
          const runtime = await loadRuntimeSpa(fileURLToPath(new URL('../../../apps/runtime/dist/', import.meta.url)), assets)
          const app = createHttpApp({
            version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
            security: { requests: kernel.requests, customDomains: createCustomDomainRouter(database, new URL(origin)) },
            rateLimiter: createRateLimiter(database, { secret: masterKey }), routes: [
              ...createFileAccessRoutes(context), ...createRespondentReceiptDocumentRoutes({ ...context, requests: kernel.requests }),
              createRespondentMediaRoute(context), runtime.verificationRoute,
              ...createDocumentVerifyRoutes(database, { storage, masterKey, requests: kernel.requests }),
            ],
          })
          const request = (url: string, token?: string, headers?: Record<string, string>, method = 'GET') =>
            app.fetch(new Request(url, { method, headers: { ...(token && { Authorization: 'Bearer ' + token }), ...headers } }))
          const receiptPath = (sessionId: string, submissionId: string) =>
            `/api/public/v1/sessions/${sessionId}/receipts/${submissionId}/document`
          const mediaPath = (sessionId: string, fileId: string) => `/api/public/v1/sessions/${sessionId}/media/${fileId}/url`
          async function check(own: typeof first, other: typeof first) {
            const receipt = receiptPath(own.respondent.id, own.responseId)
            const media = mediaPath(own.respondent.id, own.mediaId)
            expect((await request(own.origin + receipt)).status).toBe(401)
            expect((await request(own.origin + receiptPath(own.peer.id, own.responseId), own.peer.token)).status).toBe(404)
            expect((await request(own.origin + receiptPath(own.respondent.id, other.responseId), own.respondent.token)).status).toBe(404)
            expect((await request(other.origin + receipt, own.respondent.token)).status).toBe(401)
            const status = await request(own.origin + receipt, own.respondent.token,
              own.transport === 'header' ? { 'X-WF-Receipt-Transport': 'header' } : undefined)
            expect(status.status).toBe(200)
            const download = new URL(readyReceipt.parse(await status.json()).url, own.origin)
            expect(download.pathname).toBe(receipt + '/download')
            const headers = own.transport === 'header' ? { 'X-WF-Receipt-Grant': download.hash.slice(1) } : undefined
            expect((await request(download.href, undefined, headers)).status).toBe(401)
            expect((await request(other.origin + download.pathname + download.search, own.respondent.token, headers)).status).toBe(401)
            const otherDownload = receiptPath(other.respondent.id, other.responseId) + '/download'
            expect((await request(other.origin + otherDownload + download.search, other.respondent.token, headers)).status).toBe(404)
            const getReceipt = () => request(download.href, own.respondent.token, headers)
            const pdf = await getReceipt()
            expect(pdf.status).toBe(200)
            expect(pdf.headers.get('content-type')).toBe('application/pdf')
            expect(Buffer.from(await pdf.arrayBuffer())).toEqual(own.pdf)

            expect((await request(own.origin + mediaPath(own.respondent.id, other.mediaId), own.respondent.token)).status).toBe(404)
            expect((await request(other.origin + media, own.respondent.token, streamMedia)).status).toBe(401)
            expect((await request(own.origin + mediaPath(own.newer.id, own.mediaId), own.newer.token, streamMedia)).status).toBe(404)
            const inline = await request(own.origin + mediaPath(own.peer.id, own.mediaId), own.peer.token, streamMedia)
            expect(inline.status).toBe(200)
            expect(inline.headers.get('content-type')).toBe('image/png')
            expect(Buffer.from(await inline.arrayBuffer())).toEqual(own.image)
            const link = await request(own.origin + media, own.respondent.token)
            expect(link.status).toBe(200)
            const imageUrl = new URL(mediaGrant.parse(await link.json()).url)
            expect(imageUrl.origin).toBe(own.origin)
            const readMedia = () => request(imageUrl.href)
            expect(Buffer.from(await (await readMedia()).arrayBuffer())).toEqual(own.image)
            const head = await request(imageUrl.href, undefined, undefined, 'HEAD')
            expect(head.status).toBe(200)
            expect(await head.text()).toBe('')
            expect((await request(other.origin + imageUrl.pathname + imageUrl.search)).status).toBe(404)
            return { getReceipt, readMedia }
          }
          const verificationPath = (code: string) => '/api/public/v1/verify/' + code
          const digestCheck = async (code: string, sha256: string) => {
            const response = await app.fetch(new Request(origin + verificationPath(code) + '/check', {
              method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sha256 }),
            }))
            expect(response.status).toBe(200)
            return response.json()
          }
          async function checkVerification(own: typeof first, other: typeof first) {
            const path = verificationPath(own.verifyCode)
            const page = await request(origin + '/v/' + own.verifyCode)
            expect(page.status).toBe(200)
            expect(page.headers.get('x-robots-tag')).toBe('noindex, nofollow')
            expect((await request(own.origin + '/v/' + own.verifyCode)).status).toBe(404)
            expect((await request(own.origin + path)).status).toBe(404)
            const verified = await request(origin + path)
            expect(verified.status).toBe(200)
            expect(verified.headers.get('cache-control')).toBe('no-store')
            const metadata: unknown = await verified.json()
            expect(metadata).toEqual({ tenantName: own.slug, formTitle: 'Artifacts', submissionNumber: 1, status: 'valid',
              sha256: own.pdfDigest, createdAt: expect.any(String), logoUrl: expect.any(String) })
            const { logoUrl } = v.object({ logoUrl: v.string() }).parse(metadata)
            const logo = new URL(logoUrl, origin)
            expect(logo.origin).toBe(origin)
            expect(logo.pathname).toBe(path + '/logo')
            const readLogo = () => request(logo.href)
            const image = await readLogo()
            expect(image.status).toBe(200)
            expect(image.headers.get('content-type')).toBe('image/png')
            expect(Buffer.from(await image.arrayBuffer())).toEqual(own.image)
            expect((await request(origin + verificationPath(other.verifyCode) + '/logo' + logo.search)).status).toBe(404)
            expect(await digestCheck(own.verifyCode, own.pdfDigest)).toEqual({ matches: true, status: 'valid' })
            expect(await digestCheck(own.verifyCode, other.pdfDigest)).toEqual({ matches: false, status: 'valid' })
            return readLogo
          }
          const firstFiles = await check(first, second)
          const secondFiles = await check(second, first)
          const firstLogo = await checkVerification(first, second)
          const secondLogo = await checkVerification(second, first)
          await pool.query('UPDATE core.documents SET revoked_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2',
            [first.tenantId, first.documentId])
          await pool.query("UPDATE core.files SET status = 'quarantined' WHERE tenant_id = $1 AND id = $2", [first.tenantId, first.mediaId])
          expect((await firstFiles.getReceipt()).status).toBe(404)
          expect((await firstFiles.readMedia()).status).toBe(404)
          expect((await secondFiles.getReceipt()).status).toBe(200)
          expect((await secondFiles.readMedia()).status).toBe(200)
          expect(await digestCheck(first.verifyCode, first.pdfDigest)).toEqual({ matches: true, status: 'revoked' })
          expect(await digestCheck(second.verifyCode, second.pdfDigest)).toEqual({ matches: true, status: 'valid' })
          expect((await firstLogo()).status).toBe(200)
          await pool.query('UPDATE core.themes SET logo_file_id = NULL WHERE tenant_id = $1 AND id = $2', [first.tenantId, first.themeId])
          expect((await firstLogo()).status).toBe(404)
          expect((await secondLogo()).status).toBe(200)
        } finally { await kernel.stop() }
      })
    } finally { await rm(directory, { recursive: true, force: true }) }
  },
)
