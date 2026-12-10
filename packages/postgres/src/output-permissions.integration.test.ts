import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import {
  createDocumentBatchJob, createDocumentBatchRoutes, createDocumentRenderJob, createHttpApp, createLocalStorage,
  createResponseExportJob, createResponseExportRoutes, createSessionAuthenticator, sessionCookies,
} from '@wrongform/server'
import { expect, test } from 'vitest'
import { fixturePdf } from './document-pdf-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://wrongform.test'
const api = '/api/v1'
const roles = ['owner', 'admin', 'editor', 'reviewer', 'viewer'] as const
const exportsPlugin = { id: 'exports-core', package: '@wrongform/plugin-exports-core', version: '0.2.0', trust: 'core' } as const
const identity = v.object({ id: v.string() })
const link = v.object({ url: v.string() })
const page = v.object({ items: v.array(identity) })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps PDF batches and CSV exports private to each authorized requester across default roles', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-output-roles-'))
  try {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const database = identityDatabase(pool, ['plugins'])
      const masterKey = Buffer.alloc(32, 185)
      const deploy = fileURLToPath(new URL('../../../deploy/', import.meta.url))
      const kernel = await createWrongformKernel({ directory: deploy, database, installationPool: pool, plugins: [exportsPlugin],
        corePackages: new Map([[exportsPlugin.id, exportsPlugin.package]]), hookLogger: { warn() {}, error() {} } })
      try {
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
        const sessions = createIdentitySessions(database, { masterKey })
        const storage = { name: 'local', driver: createLocalStorage(directory) }
        await pool.query(`INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status,candidate_digest)
          VALUES ('pdf-chromium','0.1.0','core','{}','installed','fixture-renderer')`)
        kernel.registries.pdfRenderers.registerForReload('pdf-chromium', { name: 'chromium', configSchema: v.strictObject({}),
          render: async () => fixturePdf(1) })
        const active = { ...kernel, isCurrentPlugin: (id: string, candidate: string | null) =>
          id === 'pdf-chromium' ? candidate === 'fixture-renderer' : kernel.isCurrentPlugin?.(id, candidate) === true }
        const options = { database, kernel: active, storage, masterKey, publicUrl: origin }
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          rateLimiter: createRateLimiter(database, { secret: masterKey }),
          routes: [...createDocumentBatchRoutes(options), ...createResponseExportRoutes(options)],
        })
        const pdfWorker = createDocumentBatchJob({ ...options, render: createDocumentRenderJob(options) })
        const csvWorker = createResponseExportJob({ ...options, progress: true, report: () => expect.unreachable('Export cleanup failed') })
        const signal = new AbortController().signal
        await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('output-fixture','Output fixture','{}')")

        async function signIn(userId: string, tenantId: string) {
          const session = await sessions.issue(userId, { mfaSatisfied: false })
          await sessions.switchTenant(session, tenantId)
          const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
          return async (path: string, status: number, method = 'GET', body?: object, headers?: Record<string, string>) => {
            const response = await app.fetch(new Request(origin + path, { method,
              headers: { cookie, 'X-WF-CSRF': session.csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...headers },
              ...(body && { body: JSON.stringify(body) }),
            }))
            expect(response.status, method + ' ' + new URL(path, origin).pathname).toBe(status)
            return response
          }
        }
        type RequestOutput = Awaited<ReturnType<typeof signIn>>

        async function readyBatch(request: RequestOutput, tenantId: string, input: { formId: string; submissionIds: string[]; merge: boolean }) {
          const { id } = identity.parse(await (await request(api + '/documents/bulk', 202, 'POST', input)).json())
          await pdfWorker.handle({ tenantId, batchId: id }, signal)
          const path = api + '/document-batches/' + id
          expect(await (await request(path, 200)).json()).toMatchObject({ status: 'ready', formId: input.formId, total: 1, completed: 1 })
          return { path, ...link.parse(await (await request(path + '/url', 200)).json()) }
        }

        async function readyExport(request: RequestOutput, tenantId: string, collection: string, input: { format: string; ids: string[]; columns: string[] }) {
          const { id } = identity.parse(await (await request(collection, 202, 'POST', input)).json())
          await csvWorker.handle({ tenantId, exportId: id }, signal)
          const path = api + '/exports/' + id
          expect(await (await request(path, 200)).json()).toMatchObject({ status: 'ready', processedCount: 1, rowCount: 1 })
          return { path, id, ...link.parse(await (await request(path + '/url', 200)).json()) }
        }

        async function verifyDownload(request: RequestOutput, tenantId: string, output: { path: string; url: string }, mime: string) {
          const head = await request(output.path + '/content?tenant=' + tenantId, 200, 'HEAD')
          expect(head.body).toBeNull()
          expect(head.headers.get('content-type')).toBe(mime)
          expect(head.headers.get('cache-control')).toBe('private, no-store')
          const streamed = await request(output.path + '/content', 200)
          const bytes = new Uint8Array(await streamed.arrayBuffer())
          expect(head.headers.get('content-length')).toBe(String(bytes.length))
          expect(new Uint8Array(await (await request(output.url, 200)).arrayBuffer())).toEqual(bytes)
          const range = await request(output.path + '/content', 206, 'GET', undefined, { Range: 'bytes=0-4' })
          expect(range.headers.get('content-range')).toBe(`bytes 0-4/${bytes.length}`)
          expect(new Uint8Array(await range.arrayBuffer())).toEqual(bytes.subarray(0, 5))
          return new TextDecoder().decode(bytes)
        }

        async function denyOutput(request: RequestOutput, output: { path: string; url: string }, status: number) {
          await request(output.path, status)
          await request(output.path + '/url', status)
          await request(output.url, status)
          await request(output.path + '/content', status)
          await request(output.path + '/content', status, 'HEAD')
        }

        async function seedOrganization(slug: string, number: number) {
          const tenantId = newId('tnt')
          await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,'output-fixture','active')", [tenantId, slug])
          await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'pdf-chromium',true),($1,'exports-core',true)",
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
            users.push({ key, id, roleId, request: await signIn(id, tenantId) })
          }
          const owner = users.find(user => user.key === 'owner') ?? expect.unreachable('Expected the owner')
          const workspaceId = newId('ws')
          const formId = newId('frm')
          const versionId = newId('fv')
          const submissionId = newId('sub')
          const schema = emptySchema('en')
          await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Output workspace')", [workspaceId, tenantId])
          await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,title,slug,status,draft_schema,created_by)
            VALUES ($1,$2,$3,'Fixture form','outputs','draft',$4::jsonb,$5)`, [formId, tenantId, workspaceId, schema, owner.id])
          await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
            VALUES ($1,$2,$3,1,$4::jsonb,'current','{}',0,$5)`, [versionId, tenantId, formId, schema, owner.id])
          await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2",
            [tenantId, formId, versionId])
          await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta)
            VALUES ($1,$2,$3,$4,$5,'{}','{}')`, [submissionId, tenantId, formId, versionId, number])
          const batchInput = { formId, submissionIds: [submissionId], merge: true }
          const csvInput = { format: 'csv', ids: [submissionId], columns: ['number'] }
          const collection = api + '/forms/' + formId + '/exports'
          const batch = await readyBatch(owner.request, tenantId, batchInput)
          const csv = await readyExport(owner.request, tenantId, collection, csvInput)
          return { tenantId, users, owner, batch, csv, batchInput, csvInput, collection, number }
        }

        const north = await seedOrganization('north-outputs', 11)
        const south = await seedOrganization('south-outputs', 21)
        for (const [current, other] of [[north, south], [south, north]] as const) {
          for (const { key, request } of current.users) {
            const canExport = key === 'owner' || key === 'admin'
            const canBatch = canExport || key === 'reviewer'
            await denyOutput(request, other.batch, 404)
            await denyOutput(request, other.csv, 404)
            await request(api + '/documents/bulk', 404, 'POST', other.batchInput)
            await request(other.collection, 404, 'POST', other.csvInput)
            const history = await request(current.collection, canExport ? 200 : 403)
            if (canExport) {
              expect(page.parse(await history.json()).items.map(item => item.id)).toEqual(key === 'owner' ? [current.csv.id] : [])
            }
            if (key !== 'owner') {
              await denyOutput(request, current.batch, 404)
              await denyOutput(request, current.csv, 404)
            }
            if (canBatch) {
              const batch = key === 'owner' ? current.batch : await readyBatch(request, current.tenantId, current.batchInput)
              expect(await verifyDownload(request, current.tenantId, batch, 'application/pdf')).toMatch(/^%PDF-/u)
              if (key !== 'owner') await denyOutput(current.owner.request, batch, 404)
            } else {
              await request(api + '/documents/bulk', 403, 'POST', current.batchInput)
            }
            if (canExport) {
              const csv = key === 'owner' ? current.csv : await readyExport(request, current.tenantId, current.collection, current.csvInput)
              const content = await verifyDownload(request, current.tenantId, csv, 'text/csv; charset=utf-8')
              expect(content.trimEnd().split(/\r?\n/u).slice(1)).toEqual([String(current.number)])
              if (key !== 'owner') await denyOutput(current.owner.request, csv, 404)
            } else {
              await request(current.collection, 403, 'POST', current.csvInput)
            }
          }
        }

        for (const { tenantId, owner, batch, csv } of [north, south]) {
          await pool.query('UPDATE core.roles SET permissions = array_remove(array_remove(permissions, $3), $4) WHERE tenant_id = $1 AND id = $2',
            [tenantId, owner.roleId, 'documents:generate', 'submissions:export'])
          await denyOutput(owner.request, batch, 403)
          await denyOutput(owner.request, csv, 403)
        }
      } finally { await kernel.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 35_000)
