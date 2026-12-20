import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, newId, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { createDocumentDraftPreviewRoute, createDocumentPreviewWorker, createHttpApp, createTenantAuthenticator,
  startDocumentPreviewWorker } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

function deferred() {
  let resolve: () => void = () => {}
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('renders an authorized draft through an independent worker and private PostgreSQL row',
  { timeout: 25_000 }, async () => {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const masterKey = Buffer.alloc(32, 73)
      const { database, tenantId, formId, cookie, csrfToken, roleId } = await seedRealtimeForm(pool, masterKey)
      const foreignTenant = newId('tnt')
      await pool.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id)
        VALUES ($1,'preview-other','Other tenant','active','realtime-test')`, [foreignTenant])
      await pool.query(`INSERT INTO core.document_preview_jobs (tenant_id, id, status, expires_at)
        VALUES ($1, gen_random_uuid(), 'failed', clock_timestamp())`, [foreignTenant])
      const directory = await mkdtemp(join(tmpdir(), 'wf-preview-bridge-'))
      const keys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
      const api = await createWrongformKernel({ directory, database, installationPool: pool, secretKeys: keys, plugins: [],
        hookLogger: { warn() {}, error() {} } })
      await pool.query(`INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status,candidate_digest)
        VALUES ('pdf-chromium','0.1.0','core','{}','installed','preview-fixture')`)
      await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'pdf-chromium',true)", [tenantId])
      const routeKernel = { ...api, isCurrentPlugin: (plugin: string, candidate: string | null) =>
        plugin === 'pdf-chromium' && candidate === 'preview-fixture' }
      const report = vi.fn()
      const pdf = Buffer.from('%PDF-1.7\nSynthetic preview\n%%EOF\n')
      const png = Buffer.from('89504e470d0a1a0a', 'hex')
      const release = deferred()
      const started = deferred()
      const releaseCancelled = deferred()
      const render = vi.fn(async () => { started.resolve(); await release.promise; return pdf })
      const resolve = vi.fn(async () => ({ name: 'chromium', fullName: 'pdf-chromium/chromium', pluginId: 'pdf-chromium',
        configSchema: v.strictObject({}), render, rasterize: async () => [{ page: 1, widthPt: 595, heightPt: 842, png }] }))
      const stop = startDocumentPreviewWorker(database, createDocumentPreviewWorker({ database, keys, requests: api.requests, resolve }), report)
      try {
        const origin = 'https://preview.example.test'
        const authenticate = createTenantAuthenticator({ database, sessions: createIdentitySessions(database, { masterKey }),
          resolvePermissions: api.authorization?.resolvePermissions ?? expect.unreachable('Expected authorization') })
        const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: api.requests, publicUrl: origin, authenticate },
          rateLimiter: createRateLimiter(database, { secret: masterKey }),
          routes: [createDocumentDraftPreviewRoute(routeKernel, undefined, undefined, { database, keys, report })] })
        const preview = (authenticated: boolean, rev = 0, signal?: AbortSignal) => app.fetch(new Request(
          `${origin}/api/v1/forms/${formId}/draft/print-preview`, { method: 'POST',
            headers: { 'content-type': 'application/json', origin, ...(authenticated && { cookie, 'x-wf-csrf': csrfToken }) },
            body: JSON.stringify({ rev }), ...(signal && { signal }) }))
        expect((await preview(false)).status).toBe(401)
        expect((await preview(true, 12)).status).toBe(409)
        expect(resolve).not.toHaveBeenCalled()
        expect(api.registries.pdfRenderers.get('pdf-chromium/chromium')).toBeUndefined()

        const response = preview(true)
        await Promise.race([started.promise, response.then(premature => {
          throw new Error(`The preview ended before reaching the worker: HTTP ${premature.status}`)
        })])
        const [row] = await pool.query('SELECT id::text, input, status FROM core.document_preview_jobs WHERE tenant_id = $1', [tenantId])
        expect(row?.status).toBe('running')
        expect(Buffer.from(v.custom<Uint8Array>(item => item instanceof Uint8Array).parse(row?.input)).includes('Realtime form')).toBe(false)
        expect(await database.withTenant(foreignTenant, sql => sql.query('SELECT id FROM core.document_preview_jobs'))).toEqual([])
        release.resolve()

        const completed = await response
        expect(completed.status).toBe(200)
        expect(completed.headers.get('cache-control')).toContain('no-store')
        expect(await completed.json()).toEqual({ rev: 0, pages: [{ page: 1, widthPt: 595, heightPt: 842, png: png.toString('base64') }] })
        expect(await pool.query('SELECT id FROM core.document_preview_jobs WHERE tenant_id = $1', [tenantId])).toEqual([])
        expect(await pool.query('SELECT id FROM core.document_preview_jobs WHERE tenant_id = $1', [foreignTenant])).toEqual([])
        expect(report).not.toHaveBeenCalled()

        render.mockRejectedValueOnce(new Error('Private renderer diagnostic'))
        const failed = await preview(true)
        expect(failed.status).toBe(503)
        expect(await failed.text()).not.toContain('Private renderer diagnostic')
        expect(await pool.query('SELECT id FROM core.document_preview_jobs WHERE tenant_id = $1', [tenantId])).toEqual([])

        const cancellation = new AbortController()
        const cancelling = deferred()
        render.mockImplementationOnce(async () => { cancelling.resolve(); await releaseCancelled.promise; return pdf })
        const cancelled = preview(true, 0, cancellation.signal)
        await Promise.race([cancelling.promise, cancelled.then(premature => {
          throw new Error(`The preview ended before cancellation: HTTP ${premature.status}`)
        })])
        cancellation.abort()
        expect((await cancelled.catch(() => undefined))?.ok).not.toBe(true)
        expect(await pool.query('SELECT id FROM core.document_preview_jobs WHERE tenant_id = $1', [tenantId])).toEqual([])
        releaseCancelled.resolve()

        await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        expect((await preview(true)).status).toBe(403)
        expect(resolve).toHaveBeenCalledTimes(3)
      } finally {
        release.resolve()
        releaseCancelled.resolve()
        await stop()
        await api.stop()
        await rm(directory, { recursive: true, force: true })
      }
    })
  })
