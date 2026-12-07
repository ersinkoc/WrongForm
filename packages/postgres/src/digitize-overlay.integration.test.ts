import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createDigitizedOverlayRoutes, createHttpApp, createLocalStorage, createTenantAuthenticator } from '@wrongform/server'
import { createWrongformClient } from '@wrongform/sdk'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://digitized-overlay.example.test'
const pdf = Buffer.from('%PDF-1.7\nSynthetic blank application\n%%EOF\n')

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('opens a private digitization source as a non-published overlay without copying it twice', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 113)
    const { database, tenantId, roleId, formId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const [existing] = await pool.query('SELECT workspace_id, created_by FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const { workspace_id: workspaceId, created_by: userId } = v.object({ workspace_id: v.string(), created_by: v.string() }).parse(existing)
    const permissions = ['forms:read', 'forms:create', 'ai:use', 'documents:manage']
    const grant = (values: string[]) => pool.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2',
      [tenantId, roleId, values])
    await grant(permissions)
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-digitized-overlay-'))
    const storage = { name: 'local', driver: createLocalStorage(directory) }
    const realKernel = await createWrongformKernel({ directory, database, plugins: [], hookLogger: { warn() {}, error() {} } })
    const kernel = { ...realKernel, isCurrentPlugin: (id: string, candidate: string | null) => id === 'pdf-overlay' && candidate === 'digitized-overlay' }
    try {
      await pool.query(`
        INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
        VALUES ('pdf-overlay','0.1.0','core','{}','installed','digitized-overlay')
      `)
      await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'pdf-overlay',true)", [tenantId])
      const inspect = vi.fn(async () => ({ pages: [{ index: 0, widthPt: 600, heightPt: 800 }], fields: [] }))
      const overlay = { name: 'overlay', definitionSchema: v.strictObject({}), inspect,
        preview: async () => pdf, render: async () => pdf, plan: () => ({ baseFileId: 'unused', fontFamily: 'sans' as const, verification: false }) }
      kernel.registries.pdfOverlays.registerForReload('pdf-overlay', overlay)
      const fileId = newId('fil')
      const job = newId('aij')
      const key = `t/${tenantId}/2026/12/${fileId}`
      const sha256 = createHash('sha256').update(pdf).digest('hex')
      await storage.driver.put(key, new Response(pdf).body ?? expect.unreachable(), { size: pdf.length, mime: 'application/pdf' })
      await pool.query(`
        INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, sha256, status, owner_type, owner_id)
        VALUES ($1,$2,'local',$3,'Blank application.pdf','application/pdf',$4,$5,'clean','ai',$6)
      `, [fileId, tenantId, key, pdf.length, sha256, workspaceId])
      const nodeId = newId('nd')
      const preview = { ...emptySchema('en'), pages: [{ id: newId('pg'), children: [nodeId] }], nodes: {
        [nodeId]: { id: nodeId, kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, key: 'name',
          label: { en: 'Applicant' }, layout: { span: 12 } },
      } }
      const extraction = { sections: [{ items: [{
        label: 'Applicant', inferredType: 'text', target: { type: 'core-fields/text', version: 1 }, sensitive: false,
        origins: [{ page: 1, bbox: { x: 0.1, y: 0.25, w: 0.5, h: 0.125 } }],
      }] }] }
      await pool.query('UPDATE core.forms SET draft_schema = $3, draft_rev = 1 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, preview])
      await pool.query(`
        INSERT INTO core.ai_digitize_jobs
          (id, tenant_id, workspace_id, file_id, requested_by, requested_by_kind, locale, mode, status,
           processed_pages, total_pages, result, created_at, completed_at, applied_form_id)
        VALUES ($1,$2,$3,$4,$5,'user','en','single','ready',1,1,$6::jsonb,clock_timestamp(),clock_timestamp(),$7)
      `, [job, tenantId, workspaceId, fileId, userId, { extraction, proposal: { preview } }, formId])
      const sessions = createIdentitySessions(database, { masterKey })
      const resolvePermissions = kernel.authorization?.resolvePermissions ?? expect.unreachable()
      const authenticate = createTenantAuthenticator({ database, sessions, resolvePermissions })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, publicUrl: origin, authenticate },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: createDigitizedOverlayRoutes({ kernel, storage, scanFiles: true }),
      })
      const fetch: typeof globalThis.fetch = async (input, init) => {
        const headers = new Headers(init?.headers)
        headers.set('Cookie', cookie)
        headers.set('Origin', origin)
        return app.fetch(new Request(new URL(String(input), origin), { ...init, headers }))
      }
      const client = createWrongformClient({ fetch, tenantId, csrfToken: () => csrfToken })
      await grant(permissions.filter(permission => permission !== 'documents:manage'))
      expect(await client.digitizedOverlayAvailability(formId)).toEqual({ available: false })
      await expect(client.prepareDigitizedOverlay(formId, 1)).rejects.toMatchObject({ status: 403 })
      await grant(permissions)
      expect(await client.digitizedOverlayAvailability(formId)).toEqual({ available: true })
      await expect(client.prepareDigitizedOverlay(formId, 0)).rejects.toMatchObject({ status: 409 })
      expect(inspect).not.toHaveBeenCalled()

      const [first, repeated] = await Promise.all([client.prepareDigitizedOverlay(formId, 1), client.prepareDigitizedOverlay(formId, 1)])
      expect(first).toEqual(repeated)
      expect(first).toMatchObject({ source: { status: 'quarantined', name: 'Blank application.pdf' }, skipped: 0, placements: [{
        page: 0, rect: { xPt: 60, yPt: 200, widthPt: 300, heightPt: 100 }, binding: { kind: 'field', key: 'name' },
      }] })
      expect(first.source.fileId).not.toBe(fileId)
      expect(JSON.stringify(first)).not.toContain(key)
      expect(await pool.query('SELECT owner_type, owner_id, sha256 FROM core.files WHERE tenant_id = $1 AND id = $2', [tenantId, first.source.fileId]))
        .toEqual([{ owner_type: 'template', owner_id: formId, sha256 }])
      expect(await pool.query('SELECT overlay_file_id FROM core.ai_digitize_jobs WHERE tenant_id = $1 AND id = $2', [tenantId, job]))
        .toEqual([{ overlay_file_id: first.source.fileId }])
      expect(await pool.query('SELECT id FROM core.document_templates WHERE tenant_id = $1 AND form_id = $2', [tenantId, formId])).toEqual([])
      expect(await pool.query("SELECT COUNT(*)::int AS count FROM core.files WHERE tenant_id = $1 AND owner_type = 'template'", [tenantId]))
        .toEqual([{ count: 1 }])
    } finally { await realKernel.stop(); await rm(directory, { force: true, recursive: true }) }
  })
}, 30_000)
