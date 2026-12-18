import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { responseExportAcceptedSchema, responseExportLinkSchema } from '@wrongform/builder-core/query'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, eventEnvelopeSchema, EventProcessor, newId, Outbox, runCoreMigrations } from '@wrongform/kernel'
import type { TenantContentRouter } from '@wrongform/kernel'
import { createFormEmailRenderer, createHttpApp, createLocalStorage, createResponseExportJob, createResponseExportRoutes,
  createTenantAuthenticator, createTenantSettingsRoutes, registerResponseExportNotice } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const publicUrl = 'https://assigned-export.example.test'
const reference = 'export-fixture'
const exportPermissions = ['submissions:read', 'submissions:export', 'tenant:read']

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('exports selected responses and grants downloads only on the active assigned database', { timeout: 30_000 }, async () => {
  await withTestDatabase(async ({ pool: source }) => withTestDatabase(async ({ pool: target }) => {
    await Promise.all([runCoreMigrations(source), runCoreMigrations(target)])
    const masterKey = Buffer.alloc(32, 63)
    const { database: primary, tenantId, roleId, formId, cookie, csrfToken } = await seedRealtimeForm(source, masterKey)
    const assign = (value: string) => source.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, value])
    const setPermissions = (permissions: readonly string[]) => source.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2',
      [tenantId, roleId, permissions])
    const [original] = await source.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const workspaceId = v.string().parse(original?.workspace_id)
    await assign('dedicated:' + reference)
    await target.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
    await target.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
    await target.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspaceId, tenantId])
    const version = newId('fv')
    const submission = newId('sub')
    const schema = emptySchema('en')
    await target.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'assigned-form','Assigned form','published',$4,'fixture')`, [formId, tenantId, workspaceId, schema])
    await target.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($1,$2,$3,1,$4,'fixture','{}',0,'fixture')`, [version, tenantId, formId, schema])
    await target.query('UPDATE core.forms SET current_version_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, version])
    await target.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,values,meta)
      VALUES ($1,$2,$3,$4,42,'{}','{}'),($5,$2,$3,$4,88,'{}','{}')`, [submission, tenantId, formId, version, newId('sub')])
    await source.query(`INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status,candidate_digest)
      VALUES ('exports-core','0.1.0','core','{}','installed','fixture-export')`)
    await source.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'exports-core',true)", [tenantId])
    const database = identityDatabase(target)
    const content: Pick<TenantContentRouter, 'read' | 'write'> = {
      read: (id, _, run) => database.withTenant(id, run, { snapshot: true }), write: (id, _, run) => database.withTenant(id, run),
    }
    const root = await mkdtemp(join(tmpdir(), 'wrongform-assigned-export-'))
    const core = await createWrongformKernel({ directory: root, database: primary, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const kernel = { ...core, isCurrentPlugin: (id: string, candidate: string | null) => id === 'exports-core' && candidate === 'fixture-export' }
      let duringRender = async () => {}
      kernel.registries.exports.registerForReload('exports-core', {
        name: 'csv', label: { en: 'CSV' }, mime: 'text/csv', extension: 'csv', async write({ rows }, out) {
          const writer = out.getWriter()
          const encoder = new TextEncoder()
          try {
            for await (const row of rows) await writer.write(encoder.encode(String(row.number) + '\n'))
            await duringRender()
            await writer.close()
          } finally { writer.releaseLock() }
        },
      })
      const driver = createLocalStorage(root)
      const uploaded: string[] = []
      const storage = { name: 'local', driver: { ...driver, async put(...args: Parameters<typeof driver.put>) {
        uploaded.push(args[0])
        return driver.put(...args)
      } } }
      const resolvePermissions = kernel.authorization?.resolvePermissions ?? expect.unreachable('Expected authorization')
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        rateLimiter: createRateLimiter(primary, { secret: masterKey }),
        security: { requests: kernel.requests, publicUrl, authenticate: createTenantAuthenticator({
          database: primary, sessions: createIdentitySessions(primary, { masterKey }), resolvePermissions,
        }) },
        routes: [...createResponseExportRoutes({ kernel, storage, masterKey, publicUrl, content }), ...createTenantSettingsRoutes({ kernel, content })],
      })
      const job = createResponseExportJob({ database, kernel, storage, progress: true,
        assignment: { primary, tenantId, reference }, report: () => expect.unreachable('Export cleanup failed') })
      const collection = '/api/v1/forms/' + formId + '/exports'
      const get = (path: string) => app.fetch(new Request(publicUrl + path, { headers: { cookie } }))
      const post = (key: string) => app.fetch(new Request(publicUrl + collection, { method: 'POST',
        headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken, 'content-type': 'application/json', 'idempotency-key': key },
        body: JSON.stringify({ format: 'csv', columns: ['number'], ids: [submission], filter: { field: 'number', op: 'gte', value: 42 } }),
      }))
      expect((await post('fixture-export')).status).toBe(403)
      await setPermissions(exportPermissions)
      expect(await (await get(collection)).json()).toEqual({ items: [], nextCursor: null, formats: ['csv'] })
      const initial = await post('fixture-export')
      expect(initial.status, await initial.clone().text()).toBe(202)
      expect(initial.headers.get('ratelimit-remaining')).toBe('10')
      const queued = responseExportAcceptedSchema.parse(await initial.json())
      expect(await (await post('fixture-export')).json()).toEqual(queued)
      const location = '/api/v1/exports/' + queued.id
      expect(await (await get(location)).json()).toMatchObject({ status: 'queued', formId })
      expect(await target.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'core.export_requested'", [tenantId])).toHaveLength(1)
      expect(await source.query("SELECT sum(count)::integer AS total FROM core.rate_limit_buckets WHERE key LIKE 'response-export-create:%'"))
        .toEqual([{ total: 3 }])
      expect(await target.query("SELECT key FROM core.rate_limit_buckets WHERE key LIKE 'response-export-create:%'")).toEqual([])

      const payload = { tenantId, exportId: queued.id }
      const signal = new AbortController().signal
      duringRender = async () => { await assign('shared') }
      await job.handle(payload, signal)
      await job.markExhausted(payload)
      expect(await target.query('SELECT status, file_id FROM core.exports WHERE tenant_id = $1 AND id = $2', [tenantId, queued.id]))
        .toEqual([{ status: 'running', file_id: null }])
      expect(uploaded).toHaveLength(1)
      for (const key of uploaded) expect(await driver.head(key)).toBeNull()
      await assign('dedicated:' + reference)
      duringRender = async () => {}
      await job.handle(payload, signal)
      await job.handle(payload, signal)
      expect(await (await get(location)).json()).toMatchObject({ status: 'ready', formId, processedCount: 1, rowCount: 1 })
      expect(await target.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'export.completed'", [tenantId])).toHaveLength(1)
      expect(await source.query('SELECT id FROM core.exports WHERE tenant_id = $1', [tenantId])).toEqual([])
      expect(await source.query('SELECT id FROM core.files WHERE tenant_id = $1', [tenantId])).toEqual([])
      const reservation = newId('fil')
      await target.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,status,owner_type,owner_id)
        VALUES ($2,$1,'local',$3,'Pending','application/octet-stream',7,'uploading','ai',$4)`,
      [tenantId, reservation, `t/${tenantId}/2026/12/${reservation}`, workspaceId])
      await target.query(`INSERT INTO core.uploads (id,tenant_id,file_id,length,owner_user_id,metadata,expires_at)
        VALUES ($2,$1,$3,7,$4,'{}',clock_timestamp() + interval '1 hour')`, [tenantId, newId('upl'), reservation, newId('usr')])
      await source.query(`UPDATE core.plans p SET limits = p.limits || '{"storageBytes":10}'::jsonb
        FROM core.tenants t WHERE t.plan_id = p.id AND t.id = $1`, [tenantId])
      const storageUsage = () => get('/api/v1/tenant/usage').then(response => response.json())
      expect(await storageUsage()).toMatchObject({ limits: { storageBytes: 10 }, usage: { storageBytes: 3 },
        storage: { retainedBytes: '3', reservedBytes: '7' } })
      const blocked = responseExportAcceptedSchema.parse(await (await post('storage-denied')).json())
      const nextWrite = uploaded.length
      await job.handle({ tenantId, exportId: blocked.id }, signal)
      expect(await (await get('/api/v1/exports/' + blocked.id)).json()).toMatchObject({ status: 'failed', failureCode: 'quota.storage' })
      expect(uploaded).toHaveLength(nextWrite + 1)
      expect(await driver.head(uploaded[nextWrite] ?? expect.unreachable('Expected an unpublished output'))).toBeNull()
      expect(await target.query('SELECT id FROM core.files WHERE tenant_id = $1 AND owner_id = $2', [tenantId, blocked.id])).toEqual([])
      expect(await storageUsage()).toMatchObject({ storage: { retainedBytes: '3', reservedBytes: '7' } })
      const [finished] = await target.query("SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'export.completed'", [tenantId])
      const completed = eventEnvelopeSchema.parse(finished?.payload)
      const events = new Outbox(database, kernel.events.catalog)
      const processor = new EventProcessor(events, kernel.events.consumers, undefined, primary)
      const render = await createFormEmailRenderer()
      const send = vi.fn<Parameters<typeof registerResponseExportNotice>[0]['send']>(async () => {})
      const notice = registerResponseExportNotice({ consumers: kernel.events.consumers, database: primary, send, render, publicUrl })
      const notifyAgain = () => events.transaction({ tenantId, actor: { kind: 'system' }, now: new Date(), requestId: 'assigned-export-notice' },
        tx => tx.emit('export.completed', completed.data, { subject: completed.subject })).then(event => processor.consume(notice.id, event))
      await Promise.all([processor.consume(notice.id, completed), processor.consume(notice.id, completed)])
      expect(send).toHaveBeenCalledOnce()
      const message = send.mock.calls[0]?.[1]
      expect(message).toMatchObject({ to: 'editor@example.test', template: 'export-ready', content: { subject: 'Assigned form · Export ready' } })
      expect(message?.content?.text).toContain(`${publicUrl}/admin/forms/${formId}/submissions?export=${queued.id}`)
      expect(message?.content?.text).not.toContain('sig=')
      const link = responseExportLinkSchema.parse(await (await get(location + '/url')).json())
      const downloaded = await get(link.url)
      expect(downloaded.status).toBe(200)
      expect(await downloaded.text()).toBe('42\n')
      await setPermissions(['submissions:read'])
      await notifyAgain()
      expect(send).toHaveBeenCalledOnce()
      expect((await get(link.url)).status).toBe(403)
      await setPermissions(exportPermissions)
      await target.query("UPDATE core.files SET expires_at = clock_timestamp() - interval '1 second' WHERE tenant_id = $1 AND owner_id = $2", [tenantId, queued.id])
      expect((await get(link.url)).status).toBe(404)
      await notifyAgain()
      expect(send).toHaveBeenCalledOnce()
    } finally { await core.stop(); await rm(root, { recursive: true, force: true }) }
  }))
})
