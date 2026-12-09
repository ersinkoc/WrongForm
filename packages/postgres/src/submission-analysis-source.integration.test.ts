import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, emptySchema, EventProcessor, fileRefSchema, newId, Outbox, runCoreMigrations } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk, DatabasePool } from '@wrongform/kernel'
import { createHttpApp, createLocalStorage, createSessionAuthenticator, createSubmissionDocumentAnalysisJob, createSubmissionExtractionInsightRoute, readSubmissionDocumentSource, registerSubmissionDocumentAnalysisRequests } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('reads only a current clean extraction source within the response tenant and workspace', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 219))
    const [workspace] = await pool.query('SELECT workspace_id AS "workspaceId" FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const { workspaceId } = v.object({ workspaceId: v.string() }).parse(workspace)
    const versionId = newId('fv')
    const submissionId = newId('sub')
    const detached = newId('fil')
    const fileId = newId('fil')
    const sha256 = 'a'.repeat(64)
    const name = 'invoice.pdf'
    const mime = 'application/pdf'
    const size = 187
    await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'current','{}',0,'fixture')`, [versionId, tenantId, formId, emptySchema('en')])
    await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta)
      VALUES ($1,$2,$3,$4,1,$5::jsonb,'{}')`, [submissionId, tenantId, formId, versionId, { invoice: [{ fileId, name, mime, size }] }])
    const storageKey = `t/${tenantId}/2026/12/${fileId}`
    for (const [id, key] of [[fileId, storageKey], [detached, `t/${tenantId}/2026/12/${detached}`]] as const) {
      await pool.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id)
        VALUES ($1,$2,'local',$3,$4,$5,$6,$7,'clean','submission',$8)`, [id, tenantId, key, name, mime, size, sha256, submissionId])
    }
    const scope = { tenantId, workspaceId, formId, submissionId, versionId, revision: '1' }
    const read = (next = scope, field = 'invoice', attachment = fileId, executorTenant = tenantId) =>
      database.withTenant(executorTenant, tx => readSubmissionDocumentSource(tx, next, field, attachment))
    await expect(read()).resolves.toEqual({ fileId, name, mime, size, sha256, storageKey, adapter: 'local', status: 'clean' })
    for (const request of [{ ...scope, workspaceId: newId('ws') }, { ...scope, versionId: newId('fv') }, { ...scope, revision: '2' }]) {
      await expect(read(request)).rejects.toMatchObject({ code: 'documents.not_found' })
    }
    await expect(read(scope, 'invoice', fileId, newId('tnt'))).rejects.toMatchObject({ code: 'documents.not_found' })
    await expect(read(scope, 'invoice', detached)).rejects.toMatchObject({ code: 'documents.not_found' })
    await expect(read(scope, 'other')).rejects.toMatchObject({ code: 'documents.not_found' })
    await pool.query(`UPDATE core.files SET status = 'quarantined' WHERE tenant_id = $1 AND id = $2`, [tenantId, fileId])
    await expect(read()).rejects.toMatchObject({ code: 'documents.not_found' })
    await pool.query(`UPDATE core.files SET status = 'clean' WHERE tenant_id = $1 AND id = $2`, [tenantId, fileId])
    await pool.query('UPDATE core.submissions SET anonymized_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId])
    await expect(read()).rejects.toMatchObject({ code: 'documents.not_found' })
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each([
  { mode: 'shared', autoApply: false }, { mode: 'shared', autoApply: true }, { mode: 'assigned', autoApply: true },
] as const)('queues and stores a document suggestion on the $mode database (autoApply $autoApply)', { timeout: 30_000 }, async ({ mode, autoApply }) => {
  await withTestDatabase(async ({ pool: authority }) => {
    if (mode === 'shared') await exerciseAutomaticDocument(authority, authority, autoApply)
    else await withTestDatabase(async ({ pool, url }) => exerciseAutomaticDocument(pool, authority, autoApply, url))
  })
})

async function exerciseAutomaticDocument(pool: DatabasePool, authority: DatabasePool, autoApply: boolean, assignedUrl?: string) {
  await runCoreMigrations(authority)
  const masterKey = Buffer.alloc(32, 219)
  const { database: primary, tenantId, formId, roleId, cookie } = await seedRealtimeForm(authority, masterKey)
  const reference = 'submission-extraction'
  const assign = (target: string) => authority.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, target])
  const assignment = assignedUrl ? { primary, tenantId, reference } : undefined
  if (assignment) {
    await runCoreMigrations(pool)
    const [original] = await authority.query('SELECT workspace_id, created_by FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const { workspace_id: workspaceId, created_by: createdBy } = v.object({ workspace_id: v.string(), created_by: v.string() }).parse(original)
    await assign('dedicated:' + reference)
    await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
    await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspaceId, tenantId])
    await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'assigned-form','Assigned form','published',$4,$5)`, [formId, tenantId, workspaceId, emptySchema('en'), createdBy])
  }
  const database = assignment ? identityDatabase(pool) : primary
  const queue = assignedUrl ? new PostgresJobQueue(assignedUrl, () => expect.unreachable('Assigned document queue failed')) : undefined
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-automatic-document-'))
  const kernel = await createWrongformKernel({ directory, database: primary, plugins: [], hookLogger: { warn() {}, error() {} } })
  try {
    const queueName = 'core.ai.extractSubmissionDocument'
    if (queue) { await queue.start(); await queue.ensureQueue(queueName) }
    const storage = createLocalStorage(directory)
    const plugin = 'core-fields'
    const versionId = newId('fv')
    const submissionId = newId('sub')
    const fileId = newId('fil')
    const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0bsAAAAASUVORK5CYII=', 'base64')
    const attachment = { fileId, name: 'invoice.png', mime: 'image/png', size: bytes.length }
    const values = { invoice: [attachment], verified_total: 7 }
    const sourceId = newId('nd')
    const targetId = newId('nd')
    const existingId = newId('nd')
    const hiddenId = newId('nd')
    const base = emptySchema('en')
    const plan = { name: 'Invoice', sourceFileKey: 'invoice', targets: [{ key: 'total' }, { key: 'verified_total' }, { key: 'hidden_total' }], autoRun: true, autoApply }
    const field = { kind: 'field', version: 1, propsSchema: v.strictObject({}) }
    const fields = [
      { ...field, name: 'file', exprType: { kind: 'list', item: 'file' } as const, valueSchema: () => v.array(fileRefSchema) },
      { ...field, name: 'number', exprType: 'number', valueSchema: () => v.number() },
    ]
    for (const contribution of fields) kernel.registries.fields.registerForReload(plugin, contribution)
    const schema = { ...base, pages: base.pages.map(page => ({ ...page, children: [sourceId, targetId, existingId, hiddenId] })),
      nodes: {
        [sourceId]: { id: sourceId, kind: 'field', type: plugin + '/file', key: 'invoice', typeVersion: 1, props: {}, layout: { span: 12 } },
        [targetId]: { id: targetId, kind: 'field', type: plugin + '/number', key: 'total', typeVersion: 1, props: {}, layout: { span: 12 } },
        [existingId]: { id: existingId, kind: 'field', type: plugin + '/number', key: 'verified_total', typeVersion: 1, props: {}, layout: { span: 12 } },
        [hiddenId]: { id: hiddenId, kind: 'field', type: plugin + '/number', key: 'hidden_total', typeVersion: 1, props: {},
          layout: { span: 12 }, logic: { visible: 'false' } },
      }, settings: { ...base.settings, ai: { extract: [plan] } } }
    await authority.query("INSERT INTO core.plugin_installations (plugin_id,version,status,trust,manifest) VALUES ($1,'0.1.0','installed','core','{}')", [plugin])
    await authority.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, plugin])
    await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($1,$2,$3,1,$4,'fixture',$5,0,'fixture')`, [versionId, tenantId, formId, schema, { [plugin]: '0.1.0' }])
    await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta)
      VALUES ($1,$2,$3,$4,1,$5,'{}')`, [submissionId, tenantId, formId, versionId, values])
    const storageKey = `t/${tenantId}/2026/12/${fileId}`
    const hash = createHash('sha256').update(bytes).digest('hex')
    await storage.put(storageKey, new Response(bytes).body ?? expect.unreachable(), { size: bytes.length, mime: attachment.mime })
    await pool.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id)
      VALUES ($1,$2,'local',$3,$4,$5,$6,$7,'quarantined','submission',$8)`, [fileId, tenantId, storageKey, attachment.name, attachment.mime, bytes.length, hash, submissionId])
    const jobs = new Map<string, unknown>()
    const consumers = kernel.events.consumers
    const registrations = registerSubmissionDocumentAnalysisRequests(consumers, { async send(_name, job, { id }) {
      if (queue) return expect.unreachable('The assigned event used the primary queue')
      if (!id) throw new Error('Expected a stable job ID')
      jobs.set(id, job)
      return id
    } })
    const outbox = new Outbox(database, kernel.events.catalog)
    const origin = { tenantId, actor: { kind: 'system' } as const, now: new Date(), requestId: 'auto-document-fixture' }
    const processor = new EventProcessor(outbox, consumers, undefined, assignment && primary, queue)
    const created = await outbox.transaction(origin, tx =>
      tx.emit('submission.created', { formId, versionId, number: 1, values, meta: {} }, { subject: { type: 'submission', id: submissionId } }))
    expect(await processor.consume(registrations.submitted.id, created)).toBe('consumed')
    const queuedJobs = async () => queue
      ? (await pool.query('SELECT data FROM pgboss.job WHERE name = $1', [queueName])).map(row => row.data)
      : [...jobs.values()]
    expect(await queuedJobs()).toEqual([])
    await pool.query("UPDATE core.files SET status = 'clean' WHERE tenant_id = $1 AND id = $2", [tenantId, fileId])
    for (let scan = 0; scan < 2; scan++) {
      const accepted = await outbox.transaction(origin, tx => tx.emit('file.accepted', {
        ownerType: 'submission', ownerId: submissionId, mime: attachment.mime, size: bytes.length,
      }, { subject: { type: 'file', id: fileId } }))
      expect(await processor.consume(registrations.accepted.id, accepted)).toBe('consumed')
    }
    expect(await queuedJobs()).toEqual([{ tenantId, submissionId, eventId: created.id, revision: '1', contentRevision: '1', name: 'Invoice', fileId }])
    const [job] = await queuedJobs()
    const modelJob = newId('aij')
    const chat = vi.fn(async function* (scope: { tenantId: string; requestId: string; requireResponsePrivacy?: boolean }, input: AiChatRequest): AsyncIterable<AiChunk> {
      expect(scope.requireResponsePrivacy).toBe(true)
      expect(input.feature).toBe('submission.extract')
      await authority.query(`INSERT INTO core.ai_jobs (id,tenant_id,feature,request_id,provider,model,status,completed_at)
        VALUES ($1,$2,$3,$4,'fixture/chat','fixture-vision','completed',now())`, [modelJob, tenantId, input.feature, scope.requestId])
      yield { type: 'text', delta: '{"fields":[{"key":"total","value":42},{"key":"verified_total","value":9},{"key":"hidden_total","value":12}]}' }
      yield { type: 'done' }
    })
    const fixtureKernel = { ...kernel, isCurrentPlugin: (id: string, candidate: string | null) => id === plugin && candidate === null }
    const run = createSubmissionDocumentAnalysisJob({ database, kernel: fixtureKernel, gateway: { chat }, storage: { name: 'local', driver: storage }, ...(assignment && { assignment }) })
    const signal = AbortSignal.timeout(10_000)
    chat.mockImplementationOnce(async function* () {
      await pool.query('UPDATE core.files SET sha256 = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, fileId, 'b'.repeat(64)])
      yield { type: 'text', delta: '{"fields":[{"key":"total","value":17}]}' }
      yield { type: 'done' }
    })
    await run(job, signal)
    expect(await pool.query('SELECT id FROM core.submission_insights WHERE tenant_id = $1 AND submission_id = $2', [tenantId, submissionId])).toEqual([])
    await pool.query('UPDATE core.files SET sha256 = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, fileId, hash])
    if (assignment) {
      chat.mockImplementationOnce(async function* () {
        await assign('shared')
        yield { type: 'text', delta: '{"fields":[{"key":"total","value":17}]}' }
        yield { type: 'done' }
      })
      await run(job, signal)
      expect(await pool.query('SELECT id FROM core.submission_insights WHERE tenant_id = $1', [tenantId])).toEqual([])
      await assign('dedicated:' + reference)
      await authority.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1', [tenantId])
      await run(job, signal)
      expect(chat).toHaveBeenCalledTimes(2)
      await authority.query('UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1', [tenantId])
    }
    await run(job, signal)
    await run(job, signal)
    expect(chat).toHaveBeenCalledTimes(assignment ? 3 : 2)
    const expectedSuggestion = { name: 'Invoice', values: { total: 42, verified_total: 9, hidden_total: 12 } }
    expect(await pool.query(`SELECT kind,data,model,job_id,source_file_id,response_revision::text AS revision,
      content_revision::text AS content_revision, applied_by
      FROM core.submission_insights WHERE tenant_id = $1 AND submission_id = $2`, [tenantId, submissionId])).toEqual([{
      kind: 'extract', data: expectedSuggestion, model: 'fixture-vision', job_id: modelJob, source_file_id: fileId, revision: '1',
      content_revision: autoApply ? '2' : '1', applied_by: autoApply ? 'system' : null,
    }])
    expect(await pool.query('SELECT "values" FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId]))
      .toEqual([{ values: autoApply ? { ...values, total: 42 } : values }])
    expect(await pool.query(`SELECT payload->'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'submission.updated'`, [tenantId]))
      .toEqual(autoApply ? [{ data: { by: 'system', changedKeys: ['total'] } }] : [])
    if (assignment) {
      expect(await authority.query('SELECT id FROM core.submission_insights WHERE tenant_id = $1', [tenantId])).toEqual([])
      expect(await pool.query('SELECT id FROM core.ai_jobs WHERE tenant_id = $1', [tenantId])).toEqual([])
    }
    const { resolvePermissions } = kernel.authorization ?? expect.unreachable()
    const sessions = createIdentitySessions(primary, { masterKey })
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
      routes: [createSubmissionExtractionInsightRoute(fixtureKernel, assignment && {
        read: (id, _, run) => database.withTenant(id, run, { snapshot: true }),
      })],
    })
    const etag = `"${createHash('sha256').update(JSON.stringify(['submission', submissionId, autoApply ? '2' : '1'])).digest('hex')}"`
    const read = (attachmentId = fileId, tag = etag, name = 'Invoice') =>
      app.fetch(new Request(`http://localhost/api/v1/submissions/${submissionId}/ai/extraction?${new URLSearchParams({ name, fileId: attachmentId })}`,
        { headers: { Cookie: cookie, 'If-Match': tag } }))
    expect((await read()).status).toBe(403)
    await authority.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2',
      [tenantId, roleId, ['ai:use', 'submissions:read']])
    const suggestion = await read()
    expect(suggestion.status).toBe(200)
    expect(suggestion.headers.get('cache-control')).toBe('no-store')
    expect(await suggestion.json()).toEqual({ kind: 'extract', data: expectedSuggestion })
    expect((await read(newId('fil'))).status).toBe(404)
    expect((await read(fileId, etag, 'Different plan')).status).toBe(422)
    await pool.query('UPDATE core.files SET sha256 = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, fileId, 'c'.repeat(64)])
    const changed = await read()
    expect(changed.status).toBe(200)
    expect(await changed.json()).toBeNull()
    await pool.query('UPDATE core.submissions SET updated_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId])
    expect((await read()).status).toBe(409)
  } finally {
    try { await queue?.close() } finally {
      try { await kernel.stop() } finally { await rm(directory, { force: true, recursive: true }) }
    }
  }
}
