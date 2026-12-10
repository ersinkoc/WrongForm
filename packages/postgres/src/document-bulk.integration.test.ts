import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { documentBatchAcceptedSchema, documentBatchLinkSchema } from '@wrongform/builder-core/query'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePool, TenantContentRouter } from '@wrongform/kernel'
import { createDocumentBatchJob, createDocumentBatchRoutes, createDocumentRenderJob, createHttpApp, createLocalStorage, createTenantAuthenticator, sessionCookies } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const runInPostgres = test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')
const runScaleProof = process.env.WRONGFORM_PDF_VISUAL === '1'
const masterKey = Buffer.alloc(32, 167)
const publicUrl = 'https://document-batches.example.test'
const exportsPlugin = { id: 'exports-core', package: '@wrongform/plugin-exports-core', version: '0.2.0', trust: 'core' } as const
const reference = 'batch-fixture'

function fixturePdf(number: number) {
  const stream = `BT /F1 12 Tf 12 30 Td (Fixture response ${number}) Tj ET\n`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let pdf = '%PDF-1.7\n'
  const offsets = objects.map((object, index) => {
    const start = pdf.length
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
    return `${String(start).padStart(10, '0')} 00000 n \n`
  })
  return Buffer.from(pdf + `xref\n0 6\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`)
}

runInPostgres.each(['shared', 'assigned'] as const)(
  'generates the frozen selection, verifies access again and refuses stale or revoked source documents (%s)',
  { timeout: runScaleProof ? 240_000 : 35_000 }, async mode => {
    await withTestDatabase(async ({ pool: authority }) => {
      if (mode === 'shared') await exerciseBatch(authority, authority)
      else await withTestDatabase(async ({ pool }) => exerciseBatch(pool, authority))
    })
  })

async function exerciseBatch(pool: DatabasePool, authority: DatabasePool) {
  await runCoreMigrations(authority)
  const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(authority, masterKey)
  let content: Pick<TenantContentRouter, 'read' | 'write'> | undefined
  let workerDatabase = database
  const assign = (target: string) => authority.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, target])
  if (pool !== authority) {
    await runCoreMigrations(pool)
    const [form] = await authority.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const workspaceId = v.string().parse(form?.workspace_id)
    await assign('dedicated:' + reference)
    await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
    await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspaceId, tenantId])
    await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'assigned-form','Assigned form','draft',$4,'fixture')`, [formId, tenantId, workspaceId, emptySchema('en')])
    workerDatabase = identityDatabase(pool)
    content = { read: (id, _, run) => workerDatabase.withTenant(id, run, { snapshot: true }),
      write: (id, _, run) => workerDatabase.withTenant(id, run) }
  }

  const versionId = newId('fv')
  const first = newId('sub')
  const second = newId('sub')
  const permissions = ['submissions:read', 'documents:read', 'documents:generate']
  const setPermissions = (current: readonly string[]) => authority.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2',
    [tenantId, roleId, current])
  await setPermissions(permissions)
  await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
    VALUES ($1,$2,$3,1,$4,'fixture','{}',0,'fixture')`, [versionId, tenantId, formId, emptySchema('en')])
  await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
  await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta)
    VALUES ($1,$3,$4,$5,1,'{}','{}'),($2,$3,$4,$5,2,'{}','{}')`, [first, second, tenantId, formId, versionId])
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-document-batch-'))
  const deploy = fileURLToPath(new URL('../../../deploy/', import.meta.url))
  const kernel = await createWrongformKernel({ directory: deploy, database, installationPool: authority, plugins: [exportsPlugin],
    corePackages: new Map([[exportsPlugin.id, exportsPlugin.package]]), hookLogger: { warn() {}, error() {} } })
  try {
    await authority.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
      VALUES ('pdf-chromium','0.1.0','core','{}','installed','fixture-pdf')`)
    await authority.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'pdf-chromium',true),($1,'exports-core',true)", [tenantId])
    let number = 0
    const render = vi.fn(async () => fixturePdf(++number))
    kernel.registries.pdfRenderers.registerForReload('pdf-chromium', { name: 'chromium', configSchema: v.strictObject({}), render })
    const activeKernel = { ...kernel, isCurrentPlugin: (plugin: string, candidate: string | null) =>
      plugin === 'pdf-chromium' ? candidate === 'fixture-pdf' : kernel.isCurrentPlugin?.(plugin, candidate) === true }
    const driver = createLocalStorage(directory)
    const beforeStored = vi.fn<(storageKey: string) => Promise<void>>(async () => {})
    const storage = { name: 'local', driver: { ...driver, async put(...args: Parameters<typeof driver.put>) {
      await beforeStored(args[0])
      return driver.put(...args)
    } } }
    const options = { kernel: activeKernel, storage, masterKey, publicUrl, ...(content && { content }) }
    const workerOptions = { ...options, database: workerDatabase, ...(content && { assignment: { primary: database, tenantId, reference } }) }
    const job = createDocumentBatchJob({ ...workerOptions, render: createDocumentRenderJob(workerOptions) })
    const resolvePermissions = kernel.authorization?.resolvePermissions ?? expect.unreachable('Expected authorization')
    const sessions = createIdentitySessions(database, { masterKey })
    const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests, publicUrl, authenticate: createTenantAuthenticator({
        database, sessions, resolvePermissions,
      }) },
      rateLimiter: createRateLimiter(database, { secret: masterKey }), routes: createDocumentBatchRoutes(options),
    })
    const request = (path: string, headers: Record<string, string> = { cookie }, method = 'GET') =>
      app.fetch(new Request(new URL(path, publicUrl), { headers, method }))
    const queue = (body: object, key: string) => app.fetch(new Request(new URL('/api/v1/documents/bulk', publicUrl), {
      method: 'POST', headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken, 'content-type': 'application/json', 'idempotency-key': key },
      body: JSON.stringify(body),
    }))
    const valid = { formId, submissionIds: [second, first], merge: true }
    expect((await queue({ ...valid, submissionIds: [first, first] }, 'duplicate')).status).toBe(422)
    expect((await queue({ ...valid, submissionIds: [first, newId('sub')] }, 'unknown')).status).toBe(404)
    const accepted = await queue(valid, 'merge')
    expect(accepted.status, await accepted.clone().text()).toBe(202)
    const { id: batchId, total } = documentBatchAcceptedSchema.parse(await accepted.json())
    expect(total).toBe(2)
    const location = '/api/v1/document-batches/' + batchId
    expect(accepted.headers.get('location')).toBe(location)
    expect(await (await queue(valid, 'merge')).json()).toEqual({ id: batchId, status: 'queued', total: 2 })
    expect((await queue({ ...valid, submissionIds: [second] }, 'merge')).status).toBe(409)
    expect(await (await request(location)).json()).toEqual({ id: batchId, status: 'queued', formId, total: 2, completed: 0 })
    expect((await request(location + '/url')).status).toBe(404)
    expect((await request(location + '/content', { cookie }, 'HEAD')).status).toBe(404)
    expect(await pool.query(`SELECT submission_id FROM core.document_render_jobs WHERE tenant_id = $1 AND bulk_id = $2 ORDER BY bulk_position`,
      [tenantId, batchId])).toEqual([{ submission_id: first }, { submission_id: second }])
    expect(await pool.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'core.document_bulk_requested'", [tenantId])).toHaveLength(1)

    const signal = new AbortController().signal
    if (content) {
      expect(await authority.query('SELECT id FROM core.document_bulk_jobs WHERE tenant_id = $1', [tenantId])).toEqual([])
      await assign('shared')
      try {
        await job.handle({ tenantId, batchId }, signal)
        await job.markExhausted({ tenantId, batchId })
        expect(await pool.query('SELECT status FROM core.document_bulk_jobs WHERE tenant_id = $1 AND id = $2', [tenantId, batchId]))
          .toEqual([{ status: 'queued' }])
        expect(render).not.toHaveBeenCalled()
      } finally { await assign('dedicated:' + reference) }
    }
    await job.handle({ tenantId, batchId }, signal)
    await job.handle({ tenantId, batchId }, signal)
    expect(render).toHaveBeenCalledTimes(2)
    expect(await (await request(location)).json()).toEqual({ id: batchId, status: 'ready', formId, total: 2, completed: 2 })
    const grant = documentBatchLinkSchema.parse(await (await request(location + '/url')).json())
    expect((await request(grant.url, {})).status).toBe(401)
    const download = await request(grant.url)
    expect(download.status).toBe(200)
    expect(download.headers.get('content-type')).toBe('application/pdf')
    const result = await download.text()
    expect(result).toContain('/Count 2')
    expect(result.indexOf('Fixture response 1')).toBeGreaterThan(0)
    expect(result.indexOf('Fixture response 2')).toBeGreaterThan(result.indexOf('Fixture response 1'))
    const contentPath = location + '/content'
    const head = await request(contentPath, { cookie }, 'HEAD')
    expect(head.status).toBe(200)
    expect(head.headers.get('cache-control')).toBe('private, no-store')
    expect(head.body).toBeNull()
    const streamed = await request(contentPath + '?tenant=' + tenantId)
    expect(streamed.status).toBe(200)
    expect(await streamed.text()).toBe(result)
    const range = await request(contentPath, { cookie, range: 'bytes=0-4' })
    expect(range.status).toBe(206)
    expect(await range.text()).toBe('%PDF-')
    expect((await request(contentPath + '?tenant=' + newId('tnt'))).status).toBe(404)
    expect((await request(contentPath, {})).status).toBe(401)
    const colleague = newId('usr')
    await authority.query("INSERT INTO core.users (id,name,email) VALUES ($1,'Other editor','other-editor@example.test')", [colleague])
    await authority.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
      [newId('mem'), tenantId, colleague, roleId])
    const otherSession = await sessions.issue(colleague, { mfaSatisfied: false })
    await sessions.switchTenant(otherSession, tenantId)
    const otherCookie = sessionCookies(otherSession).map(value => value.split(';', 1)[0]).join('; ')
    expect((await request(contentPath, { cookie: otherCookie })).status).toBe(404)
    expect((await request(contentPath, { cookie: otherCookie }, 'HEAD')).status).toBe(404)
    await setPermissions(permissions.slice(0, 2))
    expect((await request(location)).status).toBe(403)
    expect((await request(location + '/url')).status).toBe(403)
    expect((await request(grant.url)).status).toBe(403)
    expect((await request(contentPath)).status).toBe(403)
    await setPermissions(permissions)
    await pool.query(`UPDATE core.documents SET revoked_at = clock_timestamp() WHERE tenant_id = $1 AND submission_id = $2`, [tenantId, first])
    expect((await request(grant.url)).status).toBe(404)
    expect((await request(contentPath, { cookie }, 'HEAD')).status).toBe(404)

    const filtered = await queue({ formId, filter: { field: 'number', op: 'eq', value: 2 }, merge: true }, 'stale')
    expect(filtered.status).toBe(202)
    const stale = documentBatchAcceptedSchema.parse(await filtered.json())
    expect(stale.total).toBe(1)
    await pool.query('UPDATE core.submissions SET revision = revision + 1 WHERE tenant_id = $1 AND id = $2', [tenantId, second])
    await job.handle({ tenantId, batchId: stale.id }, signal)
    expect(await (await request('/api/v1/document-batches/' + stale.id)).json())
      .toEqual({ id: stale.id, status: 'failed', formId, total: 1, completed: 0 })
    expect(render).toHaveBeenCalledTimes(2)
    const pendingResponse = await queue({ formId, submissionIds: [second], merge: true }, 'edited-during-upload')
    expect(pendingResponse.status).toBe(202)
    const pending = documentBatchAcceptedSchema.parse(await pendingResponse.json())
    const [batch] = await pool.query('SELECT file_id FROM core.document_bulk_jobs WHERE tenant_id = $1 AND id = $2', [tenantId, pending.id])
    const batchFileId = v.string().parse(batch?.file_id)
    let rejectedStorageKey = ''
    beforeStored.mockImplementation(async key => {
      if (!key.endsWith('/' + batchFileId)) return
      rejectedStorageKey = key
      await pool.query('UPDATE core.submissions SET revision = revision + 1 WHERE tenant_id = $1 AND id = $2', [tenantId, second])
    })
    await job.handle({ tenantId, batchId: pending.id }, signal)
    expect(await (await request('/api/v1/document-batches/' + pending.id)).json())
      .toEqual({ id: pending.id, status: 'failed', formId, total: 1, completed: 1 })
    expect(rejectedStorageKey).toContain(batchFileId)
    expect(await driver.head(rejectedStorageKey)).toBeNull()
    beforeStored.mockReset()

    if (content) {
      await authority.query(`UPDATE core.tenants SET settings = jsonb_set(settings, '{pdfa}', 'true') WHERE id = $1`, [tenantId])
      const queuedZip = await queue({ ...valid, merge: false }, 'zip')
      expect(queuedZip.status).toBe(202)
      const zip = documentBatchAcceptedSchema.parse(await queuedZip.json())
      expect(await pool.query('SELECT pdfa FROM core.document_render_jobs WHERE tenant_id = $1 AND bulk_id = $2 ORDER BY bulk_position',
        [tenantId, zip.id])).toEqual([{ pdfa: true }, { pdfa: true }])
      await job.handle({ tenantId, batchId: zip.id }, signal)
      const zipLocation = '/api/v1/document-batches/' + zip.id
      expect(await (await request(zipLocation)).json()).toEqual({ id: zip.id, formId, status: 'ready', total: 2, completed: 2 })
      const zipGrant = documentBatchLinkSchema.parse(await (await request(zipLocation + '/url')).json())
      const downloaded = await request(zipGrant.url)
      expect(downloaded.headers.get('content-type')).toBe('application/zip')
      const archive = Buffer.from(await downloaded.arrayBuffer())
      expect(archive.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]))
      const streamedZip = await request(zipLocation + '/content')
      expect(streamedZip.status).toBe(200)
      expect(streamedZip.headers.get('content-type')).toBe('application/zip')
      expect(Buffer.from(await streamedZip.arrayBuffer())).toEqual(archive)
      expect(await authority.query('SELECT id FROM core.document_bulk_jobs WHERE tenant_id = $1', [tenantId])).toEqual([])
      expect(await authority.query('SELECT id FROM core.files WHERE tenant_id = $1', [tenantId])).toEqual([])
    }

    if (runScaleProof && !content) {
      await pool.query(`
        INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta)
        SELECT 'sub_' || lpad(number::text, 26, '0'), $1, $2, $3, number, '{}', '{}' FROM generate_series(3, 1001) AS number
      `, [tenantId, formId, versionId])
      const moreThanLimit = { formId, filter: { field: 'number', op: 'gte', value: 1 }, merge: true }
      expect((await queue(moreThanLimit, 'over-limit')).status).toBe(422)
      const limit = { formId, filter: { field: 'number', op: 'lte', value: 1000 }, merge: true }
      const queued = await queue(limit, 'one-thousand')
      expect(queued.status).toBe(202)
      const large = documentBatchAcceptedSchema.parse(await queued.json())
      expect(large.total).toBe(1000)
      const baseline = process.memoryUsage().arrayBuffers
      let peak = baseline
      const sample = setInterval(() => { peak = Math.max(peak, process.memoryUsage().arrayBuffers) }, 20)
      const startedAt = performance.now()
      try { await job.handle({ tenantId, batchId: large.id }, signal) } finally { clearInterval(sample) }
      const elapsedMs = Math.round(performance.now() - startedAt)
      const largeLocation = '/api/v1/document-batches/' + large.id
      expect(await (await request(largeLocation)).json()).toEqual({ id: large.id, status: 'ready', formId, total: 1000, completed: 1000 })
      const largeLink = documentBatchLinkSchema.parse(await (await request(largeLocation + '/url')).json())
      const downloaded = await request(largeLink.url)
      expect(downloaded.status).toBe(200)
      const data = await downloaded.text()
      expect(data).toContain('/Count 1000')
      expect(data).toContain('Fixture response 1003')
      expect(render).toHaveBeenCalledTimes(1003)
      const peakBuffers = peak - baseline
      expect(peakBuffers).toBeLessThan(96 * 1024 * 1024)
      process.stdout.write(JSON.stringify({ documentBatchTotal: large.total, elapsedMs, peakBuffers }) + '\n')
    }

    const blocked = documentBatchAcceptedSchema.parse(await (await queue({ formId, submissionIds: [second], merge: true }, 'storage-denied')).json())
    const [blockedBatch] = await pool.query('SELECT file_id FROM core.document_bulk_jobs WHERE tenant_id = $1 AND id = $2', [tenantId, blocked.id])
    const blockedFileId = v.string().parse(blockedBatch?.file_id)
    let unpublishedKey: string | undefined
    beforeStored.mockImplementation(async key => {
      if (!key.endsWith('/' + blockedFileId)) return
      unpublishedKey = key
      await authority.query(`UPDATE core.plans p SET limits = p.limits || '{"storageBytes":0}'::jsonb
        FROM core.tenants t WHERE p.id = t.plan_id AND t.id = $1`, [tenantId])
    })
    await job.handle({ tenantId, batchId: blocked.id }, signal)
    expect(await (await request('/api/v1/document-batches/' + blocked.id)).json())
      .toEqual({ id: blocked.id, status: 'failed', formId, total: 1, completed: 1 })
    expect(await driver.head(unpublishedKey ?? expect.unreachable('Expected the unpublished batch'))).toBeNull()
    expect(await pool.query('SELECT id FROM core.files WHERE tenant_id = $1 AND id = $2', [tenantId, blockedFileId])).toEqual([])
  } finally { await kernel.stop(); await rm(directory, { recursive: true, force: true }) }
}
