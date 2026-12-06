import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createDocumentRenderJob, createDocumentRenderRoutes, createHttpApp, createLocalStorage, createTenantAuthenticator, createTenantSettingsRoutes } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const pdf = Buffer.from('%PDF-1.7\n' +
  '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
  '2 0 obj\n<< /Type /Pages /Count 1 /Kids [3 0 R] >>\nendobj\n' +
  '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>\nendobj\n' +
  'trailer\n<< /Root 1 0 R /Size 4 >>\n%%EOF\n')

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('pins PDF/A from the published form and tenant at queue time and stores the archive', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 63)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const directory = await mkdtemp(join(tmpdir(), 'wf-pdfa-files-'))
    const core = await createWrongformKernel({ directory, database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const kernel = { ...core, isCurrentPlugin: (id: string, digest: string | null) => id === 'pdf-chromium' && digest === 'fixture-pdf' }
      kernel.registries.pdfRenderers.registerForReload('pdf-chromium', { name: 'chromium', configSchema: v.strictObject({}), render: async () => pdf })
      await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
        VALUES ('pdf-chromium','0.1.0','core','{}','installed','fixture-pdf')`)
      await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'pdf-chromium',true)", [tenantId])
      const permissions = ['submissions:read', 'documents:read', 'documents:generate', 'tenant:read', 'tenant:manage']
      await pool.query('UPDATE core.roles SET permissions = $3::text[] WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, permissions])

      const schema = emptySchema('en')
      const inheritedVersion = newId('fv')
      const overrideVersion = newId('fv')
      await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
        VALUES ($1,$2,$3,1,$4,'first','{}',0,'fixture'), ($5,$2,$3,2,$6,'next','{}',0,'fixture')`,
      [inheritedVersion, tenantId, formId, schema, overrideVersion, { ...schema, print: { ...schema.print, pdfa: false } }])
      const inherited = newId('sub')
      const overridden = newId('sub')
      await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta)
        VALUES ($1,$2,$3,$4,1,'{}','{}'), ($5,$2,$3,$6,2,'{}','{}')`,
      [inherited, tenantId, formId, inheritedVersion, overridden, overrideVersion])

      const publicUrl = 'https://archive.example.test'
      const storage = { name: 'local', driver: createLocalStorage(directory) }
      const sessions = createIdentitySessions(database, { masterKey })
      const authorization = kernel.authorization ?? expect.unreachable('Missing authorization')
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, publicUrl, authenticate: createTenantAuthenticator({ database, sessions,
          resolvePermissions: authorization.resolvePermissions }) },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: [...createDocumentRenderRoutes({ kernel, storageAvailable: true }), ...createTenantSettingsRoutes({ kernel })],
      })
      const tenantRoute = publicUrl + '/api/v1/tenant'
      const mutationHeaders = { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' }
      async function configure(pdfa: boolean) {
        const current = await app.fetch(new Request(tenantRoute, { headers: { cookie } }))
        const etag = current.headers.get('etag') ?? expect.unreachable('Missing settings revision')
        const updated = await app.fetch(new Request(tenantRoute, { method: 'PATCH', headers: { ...mutationHeaders, 'if-match': etag },
          body: JSON.stringify({ settings: { pdfa } }) }))
        expect(updated.status).toBe(200)
        expect(await updated.json()).toMatchObject({ settings: { pdfa } })
      }
      async function queue(submission: string) {
        const accepted = await app.fetch(new Request(`${publicUrl}/api/v1/submissions/${submission}/documents`, {
          method: 'POST', headers: mutationHeaders, body: '{}',
        }))
        expect(accepted.status).toBe(202)
        return v.object({ id: v.string() }).parse(await accepted.json()).id
      }

      await configure(true)
      const archive = await queue(inherited)
      const ordinary = await queue(overridden)
      await configure(false)
      const newer = await queue(inherited)
      expect(await pool.query('SELECT id, pdfa FROM core.document_render_jobs WHERE tenant_id = $1 ORDER BY id', [tenantId]))
        .toEqual([{ id: archive, pdfa: true }, { id: ordinary, pdfa: false }, { id: newer, pdfa: false }])
      const worker = createDocumentRenderJob({ database, kernel, storage, publicUrl })
      await worker.handle({ tenantId, documentId: archive }, new AbortController().signal)
      const [stored] = await pool.query(`SELECT j.status, f.storage_key AS "storageKey" FROM core.document_render_jobs j
        JOIN core.files f ON f.tenant_id = j.tenant_id AND f.id = j.file_id WHERE j.tenant_id = $1 AND j.id = $2`, [tenantId, archive])
      const record = v.strictObject({ status: v.literal('ready'), storageKey: v.string() }).parse(stored)
      const output = Buffer.from(await new Response(await storage.driver.get(record.storageKey)).arrayBuffer())
      expect(output.includes('<pdfaid:conformance>B</pdfaid:conformance>')).toBe(true)
      expect(output.includes('<pdfaid:part>2</pdfaid:part>')).toBe(true)
    } finally { await core.stop(); await rm(directory, { recursive: true, force: true }) }
  })
})
