import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createDocumentRenderJob, createDocumentRenderRoutes, createDocumentTemplateRoutes, createHttpApp, createLocalStorage,
  createTenantAuthenticator } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const publicUrl = 'https://signing.example.test'
const rendererBytes = Buffer.from('%PDF-1.7\nRenderer fixture\n%%EOF\n')
const finalizedBytes = Buffer.from('%PDF-1.7\nFinalized fixture\n%%EOF\n')
const signerBytes = Buffer.from('%PDF-1.7\nSigning-provider fixture output\n%%EOF\n')
const signerId = 'signing-fixture'
const policy = { provider: signerId + '/pdf', reason: 'Publication approved',
  visible: { page: 1, rect: { xPt: 10, yPt: 20, wPt: 80, hPt: 26 } } }

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('pins the signing policy and stores only final signer output', { timeout: 25_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 63)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const directory = await mkdtemp(join(tmpdir(), 'wf-signing-fixture-'))
    const core = await createWrongformKernel({ directory, database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const kernel = { ...core, isCurrentPlugin: (id: string, candidate: string | null) => candidate === id + '-active',
        configurations: { forTenant: async (id: string, tenant: string) => {
          expect([id, tenant]).toEqual([signerId, tenantId])
          return { profile: 'fixture' }
        } } }
      for (const id of ['pdf-chromium', 'pdf-designer', signerId]) {
        await pool.query(`INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status,candidate_digest)
          VALUES ($1,'0.1.0','core','{}','installed',$2)`, [id, id + '-active'])
        await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, id])
      }
      kernel.registries.pdfRenderers.registerForReload('pdf-chromium', { name: 'chromium', configSchema: v.strictObject({}), render: async () => rendererBytes })
      kernel.registries.pdfLayouts.registerForReload('pdf-designer', { name: 'designed', definitionSchema: v.strictObject({}),
        plan: () => ({ publishedFileIds: [], tenantLogo: false, verification: false }),
        render: () => ({ html: '<p>Signing fixture</p>', paper: 'A4', orientation: 'portrait',
          marginsMm: { top: 10, bottom: 10, left: 10, right: 10 }, assets: {} }) })
      let invalid = false
      const sign = vi.fn(async (bytes: Uint8Array, input: { readonly reason: string }, config: { readonly profile: string }, signal: AbortSignal) => {
        expect(Buffer.from(bytes)).toEqual(finalizedBytes)
        expect(config.profile).toBe('fixture')
        expect(input.reason).toBe(policy.reason)
        signal.throwIfAborted()
        return invalid ? bytes : signerBytes
      })
      kernel.registries.signingProviders.registerForReload(signerId, { name: 'pdf', configSchema: v.strictObject({ profile: v.string() }), sign })
      kernel.hooks.on({ id: 'pdf-designer', trust: 'core' }, 'document.afterRender', ({ bytes }) => {
        expect(Buffer.from(bytes)).toEqual(rendererBytes)
        return { bytes: finalizedBytes }
      })
      await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read','documents:read','documents:generate','documents:manage'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const versionId = newId('fv')
      const submissionId = newId('sub')
      await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
        VALUES ($1,$2,$3,1,$4,'first','{}',0,'fixture')`, [versionId, tenantId, formId, emptySchema('en')])
      await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
      await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,values,meta)
        VALUES ($1,$2,$3,$4,1,'{}','{}')`, [submissionId, tenantId, formId, versionId])
      const storage = { name: 'local', driver: createLocalStorage(directory) }
      const sessions = createIdentitySessions(database, { masterKey })
      const authorization = kernel.authorization ?? expect.unreachable('Missing authorization')
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, publicUrl, authenticate: createTenantAuthenticator({ database, sessions,
          resolvePermissions: authorization.resolvePermissions }) },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: [...createDocumentRenderRoutes({ kernel, storageAvailable: true }), ...createDocumentTemplateRoutes(kernel, storage)],
      })
      const write = (path: string, body: object, etag?: string) => app.fetch(new Request(publicUrl + path, {
        method: etag ? 'PATCH' : 'POST', body: JSON.stringify(body), headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken,
          'content-type': 'application/json', 'idempotency-key': randomUUID(), ...(etag && { 'if-match': etag }) },
      }))
      const templatePath = '/api/v1/document-templates'
      const templateInput = { formId, name: 'Signed document', definition: {} }
      expect((await write(templatePath, { ...templateInput, sign: { ...policy, provider: 'unavailable/plugin' } })).status).toBe(503)
      const template = await write(templatePath, { ...templateInput, sign: policy })
      expect(template.status).toBe(201)
      const { id: templateId } = v.object({ id: v.string() }).parse(await template.json())
      const templateItem = templatePath + '/' + templateId
      const readTemplate = await app.fetch(new Request(publicUrl + templateItem, { headers: { cookie } }))
      expect(await readTemplate.json()).toMatchObject({ version: 1, sign: policy })
      const preserved = await write(templateItem, { name: 'Signed document v2', definition: {} }, template.headers.get('etag') ?? expect.unreachable())
      expect(preserved.status).toBe(200)
      expect(await preserved.json()).toMatchObject({ version: 2, sign: policy })
      async function queue() {
        const accepted = await write(`/api/v1/submissions/${submissionId}/documents`, { templateId })
        expect(accepted.status).toBe(202)
        return v.object({ id: v.string() }).parse(await accepted.json()).id
      }
      const signed = await queue()
      const fails = await queue()
      const cleared = await write(templateItem, { name: 'Unsigned document', definition: {}, sign: null }, preserved.headers.get('etag') ?? expect.unreachable())
      expect(cleared.status).toBe(200)
      expect(await cleared.json()).not.toHaveProperty('sign')
      const unsigned = await queue()
      const worker = createDocumentRenderJob({ database, kernel, storage, publicUrl })
      const signal = new AbortController().signal
      await worker.handle({ tenantId, documentId: signed }, signal)
      expect(sign).toHaveBeenCalledOnce()
      expect(sign.mock.calls[0]?.[1]).toEqual({ reason: policy.reason, visible: policy.visible })
      await worker.handle({ tenantId, documentId: unsigned }, signal)
      expect(sign).toHaveBeenCalledOnce()
      invalid = true
      await expect(worker.handle({ tenantId, documentId: fails }, signal)).rejects.toMatchObject({ code: 'document.invalid_output' })
      const records = await pool.query(`SELECT d.id,d.sha256,d.template_version AS version,f.storage_key AS "storageKey"
        FROM core.documents d JOIN core.files f ON f.tenant_id = d.tenant_id AND f.id = d.file_id
        WHERE d.tenant_id = $1 ORDER BY version`, [tenantId])
      expect(records).toEqual([
        { id: signed, version: 2, sha256: createHash('sha256').update(signerBytes).digest('hex'), storageKey: expect.any(String) },
        { id: unsigned, version: 3, sha256: createHash('sha256').update(finalizedBytes).digest('hex'), storageKey: expect.any(String) },
      ])
      const key = v.string().parse(records[0]?.storageKey)
      expect(Buffer.from(await new Response(await storage.driver.get(key)).arrayBuffer())).toEqual(signerBytes)
    } finally { await core.stop(); await rm(directory, { recursive: true, force: true }) }
  })
})
