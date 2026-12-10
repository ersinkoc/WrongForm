import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, digitizeJobAccepted, emptySchema,
  newId, runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import { createDigitizedOverlayRoutes, createDigitizeImageRoutes, createDigitizeJobRoutes, createDigitizeSourceRoutes,
  createHttpApp, createLocalStorage, createSessionAuthenticator, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { digitizeDocxFixture, digitizeDocxMime } from './digitize-test-fixtures.js'
import { fixturePdf } from './document-pdf-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://wrongform.test'
const jobs = '/api/v1/ai/digitize'
const roles = ['owner', 'admin', 'editor', 'reviewer', 'viewer'] as const
const overlay = { id: 'pdf-overlay', package: '@wrongform/plugin-pdf-overlay', version: '0.1.0', trust: 'core' } as const
const pdf = fixturePdf(1)
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64')
const formats = [
  { route: 'sources', name: 'form.pdf', mime: 'application/pdf', body: pdf },
  { route: 'images', name: 'page.png', mime: 'image/png', body: png },
  { route: 'docx', name: 'form.docx', mime: digitizeDocxMime, body: digitizeDocxFixture },
] as const
const receipt = v.strictObject({ fileId: v.string(), name: v.string(), mime: v.string(), size: v.number(), status: v.literal('clean') })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('separates workspace digitization from requester-owned jobs and overlays for each default role', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-digitization-roles-'))
  try {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const database = identityDatabase(pool, ['plugins'])
      const masterKey = Buffer.alloc(32, 186)
      const deploy = fileURLToPath(new URL('../../../deploy/', import.meta.url))
      const kernel = await createWrongformKernel({ directory: deploy, database, installationPool: pool, plugins: [overlay],
        corePackages: new Map([[overlay.id, overlay.package]]), hookLogger: { warn() {}, error() {} } })
      try {
        await pool.query(`INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status,candidate_digest)
          VALUES ('pdf-chromium','0.1.0','core','{}','installed','fixture-renderer')`)
        kernel.registries.pdfRenderers.registerForReload('pdf-chromium', { name: 'chromium', configSchema: v.strictObject({}),
          render: async () => pdf, rasterize: async () => [{ page: 1, widthPt: 595, heightPt: 842, png }] })
        const active = { ...kernel, isCurrentPlugin: (id: string, candidate: string | null) =>
          id === 'pdf-chromium' ? candidate === 'fixture-renderer' : kernel.isCurrentPlugin?.(id, candidate) === true }
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
        const sessions = createIdentitySessions(database, { masterKey })
        const authenticate = createSessionAuthenticator({ sessions, resolvePermissions })
        const storage = { name: 'local', driver: createLocalStorage(directory) }
        const options = { kernel: active, storage, scanFiles: false }
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate },
          rateLimiter: createRateLimiter(database, { secret: masterKey }),
          routes: [...createDigitizeSourceRoutes(options), ...createDigitizeImageRoutes(options), ...createDigitizedOverlayRoutes(options),
            ...createDigitizeJobRoutes({ kernel: active, authenticate, storageAvailable: true })],
        })
        await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('digitize-fixture','Digitization fixture','{}')")

        async function signIn(userId: string, tenantId: string) {
          const session = await sessions.issue(userId, { mfaSatisfied: false })
          await sessions.switchTenant(session, tenantId)
          const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
          return async (path: string, status: number, method = 'GET', body?: object, headers?: Record<string, string>) => {
            const response = await app.fetch(new Request(origin + path, { method,
              headers: { cookie, 'X-WF-CSRF': session.csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...headers },
              ...(body && { body: body instanceof Uint8Array ? new Uint8Array(body) : JSON.stringify(body) }),
            }))
            expect(response.status, method + ' ' + path).toBe(status)
            return response
          }
        }

        async function seedOrganization(slug: string) {
          const tenantId = newId('tnt')
          const workspaceId = newId('ws')
          const otherWorkspaceId = newId('ws')
          await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,'digitize-fixture','active')", [tenantId, slug])
          await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Digitization'),($3,$2,'Other workspace')",
            [workspaceId, tenantId, otherWorkspaceId])
          await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'pdf-chromium',true),($1,'pdf-overlay',true)", [tenantId])
          const users = []
          for (const key of roles) {
            const userId = newId('usr')
            const roleId = newId('rol')
            const formId = newId('frm')
            await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [userId, key, `${key}@${slug}.example.test`])
            await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
              [roleId, tenantId, key, systemRolePermissions[key]])
            await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
              [newId('mem'), tenantId, userId, roleId])
            const preview = emptySchema('en')
            await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,title,slug,status,draft_schema,created_by)
              VALUES ($1,$2,$3,'Fixture form',$4,'draft',$5::jsonb,$6)`, [formId, tenantId, workspaceId, key, preview, userId])
            const statusPath = `/api/v1/forms/${formId}/draft/digitized-overlay`
            const request = await signIn(userId, tenantId)
            const allowed = key === 'owner' || key === 'admin' || key === 'editor'
            const sources = `/api/v1/workspaces/${workspaceId}/ai/digitize`
            const uploaded = []
            for (const format of formats) {
              const path = `${sources}/${format.route}`
              const headers = { 'Content-Type': format.mime, 'X-WF-Filename': format.name, 'Idempotency-Key': 'fixture-source' }
              const result = await request(path, allowed ? 201 : 403, 'POST', format.body, headers)
              if (!allowed) continue
              const file = receipt.parse(await result.json())
              expect(file).toMatchObject({ name: format.name, mime: format.mime })
              expect(await (await request(`${path}/${file.fileId}`, 200)).json()).toEqual(file)
              await request(`/api/v1/workspaces/${otherWorkspaceId}/ai/digitize/${format.route}/${file.fileId}`, 404)
              uploaded.push({ format, path, headers, file })
            }
            const available = await request(statusPath, 200)
            expect(await available.json()).toEqual({ available: false })
            if (!allowed) {
              await request(statusPath, 403, 'POST', { rev: 0 })
              users.push({ key, roleId, request, statusPath, allowed })
              continue
            }
            const input = { workspaceId, fileId: uploaded[0]?.file.fileId ?? expect.unreachable('Expected a PDF source'), locale: 'en' }
            const accepted = await request(jobs, 202, 'POST', input, { 'Idempotency-Key': 'fixture-job' })
            const { id } = digitizeJobAccepted.parse(await accepted.json())
            const jobPath = `${jobs}/${id}`
            expect(accepted.headers.get('Location')).toBe(jobPath)
            expect(await (await request(jobPath, 200)).json()).toMatchObject({ id, status: 'queued', result: null })
            const result = { extraction: { sections: [] }, proposal: { preview } }
            await pool.query(`UPDATE core.ai_digitize_jobs SET status = 'ready', revision = 2, result = $3::jsonb,
              completed_at = clock_timestamp(), processed_pages = 1, total_pages = 1, applied_form_id = $4
              WHERE tenant_id = $1 AND id = $2`, [tenantId, id, result, formId])
            expect(await (await request(jobPath, 200)).json()).toMatchObject({ id, status: 'ready', result })
            const progress = await request(jobPath + '/events', 200)
            expect(progress.headers.get('Content-Type')).toContain('text/event-stream')
            const frame = await progress.text()
            expect(frame).toContain('event: progress\nid: 2\n')
            expect(frame).toContain('"status":"ready"')
            expect(frame).not.toContain('"result"')
            expect(await (await request(statusPath, 200)).json()).toEqual({ available: true })
            const draft = await request(statusPath, 200, 'POST', { rev: 0 })
            const layout = v.object({ source: receipt }).parse(await draft.json())
            expect(layout.source.fileId).not.toBe(input.fileId)
            users.push({ key, roleId, request, statusPath, allowed, uploaded, input, jobPath })
          }
          const owner = users.find(user => user.key === 'owner' && user.allowed)
          if (!owner?.jobPath || !owner.uploaded || !owner.input) return expect.unreachable('Expected an owner digitization job')
          return { users, owner: { ...owner, jobPath: owner.jobPath, uploaded: owner.uploaded, input: owner.input }, tenantId }
        }

        const north = await seedOrganization('north-digitize')
        const south = await seedOrganization('south-digitize')
        for (const [current, foreign] of [[north, south], [south, north]] as const) {
          for (const user of current.users) {
            const foreignWorkspaceStatus = user.allowed ? 404 : 403
            for (const { path, format, file, headers } of foreign.owner.uploaded) {
              await user.request(path, foreignWorkspaceStatus, 'POST', format.body, headers)
              await user.request(`${path}/${file.fileId}`, foreignWorkspaceStatus)
            }
            await user.request(jobs, foreignWorkspaceStatus, 'POST', foreign.owner.input, { 'Idempotency-Key': 'foreign-job' })
            await user.request(foreign.owner.jobPath, 404)
            await user.request(foreign.owner.jobPath + '/events', 404)
            await user.request(foreign.owner.statusPath, 404)
            await user.request(foreign.owner.statusPath, 404, 'POST', { rev: 0 })
            if (user.key === 'owner') continue
            await user.request(current.owner.jobPath, 404)
            await user.request(current.owner.jobPath + '/events', 404)
            expect(await (await user.request(current.owner.statusPath, 200)).json()).toEqual({ available: false })
            await user.request(current.owner.statusPath, user.allowed ? 404 : 403, 'POST', { rev: 0 })
            if (!user.allowed) {
              for (const { path, file } of current.owner.uploaded) await user.request(`${path}/${file.fileId}`, 403)
              await user.request(jobs, 403, 'POST', current.owner.input, { 'Idempotency-Key': 'denied-job' })
            }
          }
          await pool.query("UPDATE core.roles SET permissions = array_remove(permissions,'ai:use') WHERE tenant_id = $1 AND id = $2",
            [current.tenantId, current.owner.roleId])
          await current.owner.request(current.owner.jobPath, 403)
          await current.owner.request(current.owner.jobPath + '/events', 403)
          expect(await (await current.owner.request(current.owner.statusPath, 200)).json()).toEqual({ available: false })
          await current.owner.request(current.owner.statusPath, 403, 'POST', { rev: 0 })
        }
      } finally { await kernel.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 40_000)
