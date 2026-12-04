import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createDocumentReadRoutes, createFileAccessRoutes, createHttpApp, createLocalStorage, createTenantAuthenticator } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('downloads a document only with a valid signature and current workspace permission', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 63)
    const { database, tenantId, formId, roleId, cookie } = await seedRealtimeForm(pool, masterKey)
    const versionId = newId('fv')
    const submissionId = newId('sub')
    const templateId = newId('dt')
    const documentId = newId('doc')
    const fileId = newId('fil')
    const bytes = Buffer.from('%PDF-1.7\nSynthetic fixture\n%%EOF\n')
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const storageKey = `t/${tenantId}/2026/03/${fileId}`
    await database.withTenant(tenantId, async tx => {
      await tx.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
        VALUES ($1,$2,$3,1,$4,'fixture','{}',0,'fixture')`, [versionId, tenantId, formId, emptySchema('en')])
      await tx.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta)
        VALUES ($1,$2,$3,$4,1,'{}','{}')`, [submissionId, tenantId, formId, versionId])
      await tx.query(`INSERT INTO core.document_templates (id, tenant_id, form_id, name, kind, current_version)
        VALUES ($1,$2,$3,'Automatic','auto',1)`, [templateId, tenantId, formId])
      await tx.query(`INSERT INTO core.document_template_versions (tenant_id, template_id, version, definition)
        VALUES ($1,$2,1,'{}')`, [tenantId, templateId])
      await tx.query(`INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, sha256, status, owner_type, owner_id)
        VALUES ($1,$2,'local',$3,'response-1.pdf','application/pdf',$4,$5,'clean','document',$6)`, [fileId, tenantId, storageKey, bytes.length, sha256, documentId])
      await tx.query(`INSERT INTO core.documents (id, tenant_id, submission_id, template_id, template_version, file_id, sha256, verify_code)
        VALUES ($1,$2,$3,$4,1,$5,$6,'1ABCDEFGHJ')`, [documentId, tenantId, submissionId, templateId, fileId, sha256])
    })
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-document-access-'))
    const kernel = await createWrongformKernel({ directory, database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const storage = { name: 'local', driver: createLocalStorage(directory) }
      await storage.driver.put(storageKey, new Response(bytes).body ?? expect.unreachable(), { size: bytes.length, mime: 'application/pdf' })
      const publicUrl = 'https://document-access.example.test'
      const options = { database, kernel, storage, masterKey, publicUrl }
      const sessions = createIdentitySessions(database, { masterKey })
      const authorization = kernel.authorization ?? expect.unreachable('Missing authorization')
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, publicUrl, authenticate: createTenantAuthenticator({ database, sessions,
          resolvePermissions: authorization.resolvePermissions }) },
        routes: [...createDocumentReadRoutes(options), ...createFileAccessRoutes(options)] })
      const request = (path: string, headers: Record<string, string> = { cookie }) => app.fetch(new Request(new URL(path, publicUrl), { headers }))
      const collection = `/api/v1/submissions/${submissionId}/documents`
      const resource = `/api/v1/documents/${documentId}`
      const grantRole = (permissions: string[]) => pool.query('UPDATE core.roles SET permissions = $3::text[] WHERE tenant_id = $1 AND id = $2',
        [tenantId, roleId, permissions])
      await grantRole(['submissions:read'])
      expect((await request(collection)).status).toBe(403)
      await grantRole(['submissions:read', 'documents:read'])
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
      const range = await request(url, { cookie, range: 'bytes=0-4' })
      expect(range.status).toBe(206)
      expect(await range.text()).toBe('%PDF-')
      await grantRole(['submissions:read'])
      expect((await request(url)).status).toBe(403)
      await grantRole(['submissions:read', 'documents:read'])
      await pool.query('UPDATE core.documents SET revoked_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, documentId])
      expect((await request(url)).status).toBe(404)
      expect(await (await request(resource)).json()).toMatchObject({ downloadable: false })
      await pool.query('UPDATE core.submissions SET anonymized_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId])
      expect((await request(resource)).status).toBe(404)
      expect((await request(collection)).status).toBe(404)
    } finally { await kernel.stop(); await rm(directory, { recursive: true, force: true }) }
  })
})
