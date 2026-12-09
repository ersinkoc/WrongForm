import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, EventProcessor, newId, runCoreMigrations } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk, DatabasePool, TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { createHttpApp, createLocalStorage, createSessionAuthenticator, createSubmissionAnalysis, createSubmissionAnalysisPreviewRoute, createSubmissionInsightsRoute, createSubmissionTextAnalysisJob, registerSubmissionTextAnalysisRequests } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withLocalAiEval } from './local-ai-eval-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const plugin = 'submission-analysis-fixtures'
const values = { story: 'Need an invoice', ignored: 'unselected text' }

async function seedSummaryOrganization(pool: DatabasePool) {
  await runCoreMigrations(pool)
  const masterKey = Buffer.alloc(32, 221)
  const identity = await seedRealtimeForm(pool, masterKey)
  const { tenantId, roleId } = identity
  const [membership] = await pool.query('SELECT user_id AS "userId" FROM core.memberships WHERE tenant_id = $1 AND role_id = $2', [tenantId, roleId])
  const { userId } = v.object({ userId: v.string() }).parse(membership)
  return { ...identity, masterKey, userId }
}

async function seedSummaryResponse(pool: DatabasePool, identity: Awaited<ReturnType<typeof seedSummaryOrganization>>, maxWords: number,
  automatic = false, applyAsTag = false, attachment?: { readonly fileId: string; readonly name: string; readonly size: number; readonly mime: string },
  authority = pool) {
  const { tenantId, formId } = identity
  const versionId = newId('fv')
  const submissionId = newId('sub')
  const nodeId = newId('nd')
  const schema = emptySchema('en')
  const page = schema.pages[0] ?? expect.unreachable()
  const documentNode = newId('nd')
  const publication = { ...schema, pages: [{ ...page, children: [nodeId, ...(attachment ? [documentNode] : [])] }], nodes: {
    [nodeId]: { id: nodeId, kind: 'field', type: `${plugin}/text`, typeVersion: 1, props: {}, layout: { span: 12 }, key: 'story' },
    ...(attachment && { [documentNode]: { id: documentNode, kind: 'field', type: `${plugin}/file`, typeVersion: 1,
      props: {}, layout: { span: 12 }, key: 'attachment' } }),
  }, settings: { ...schema.settings, ai: {
    summarize: { sources: ['story'], maxWords, autoRun: automatic, ...(attachment && { documentSources: ['attachment'] }) },
    ...(automatic && { classify: { sources: ['story'], autoRun: true, applyAsTag,
      labels: [{ key: 'billing', description: 'Invoice requests' }] } }),
  } } }
  await authority.query(`INSERT INTO core.plugin_installations (plugin_id,version,status,trust,manifest)
    VALUES ($1,'0.1.0','installed','core','{}')`, [plugin])
  await authority.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, plugin])
  await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
    VALUES ($1,$2,$3,1,$4::jsonb,'current',$5::jsonb,0,'fixture')`, [versionId, tenantId, formId, publication, { [plugin]: '0.1.0' }])
  await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta)
    VALUES ($1,$2,$3,$4,1,$5::jsonb,'{}')`, [submissionId, tenantId, formId, versionId, { ...values, ...(attachment && { attachment }) }])
  return { ...identity, submissionId, versionId }
}

async function emitAnalysisFixture(kernel: WrongformKernel, { tenantId, formId, versionId, submissionId }: Awaited<ReturnType<typeof seedSummaryResponse>>) {
  const outbox = kernel.events.outbox ?? expect.unreachable('Expected an outbox')
  const event = await outbox.transaction({ tenantId, actor: { kind: 'system' }, now: new Date(), requestId: 'auto-analysis' },
    tx => tx.emit('submission.created', { formId, versionId, number: 1, values, meta: {} }, { subject: { type: 'submission', id: submissionId } }))
  return { event, processor: new EventProcessor(outbox, kernel.events.consumers) }
}

function summaryPreview(
  kernel: WrongformKernel, gateway: Parameters<typeof createSubmissionAnalysisPreviewRoute>[1],
  { database, masterKey, submissionId, cookie, csrfToken }: Awaited<ReturnType<typeof seedSummaryResponse>>,
  storage?: Parameters<typeof createSubmissionAnalysisPreviewRoute>[2],
  content?: Pick<TenantContentReader, 'read'>,
) {
  const field = { name: 'text', kind: 'field', version: 1, propsSchema: v.strictObject({}), exprType: 'string' }
  kernel.registries.fields.registerForReload(plugin, field)
  const fixtureKernel = {
    ...kernel,
    isCurrentPlugin: (id: string, candidate: string | null) => id === plugin ? candidate === null : kernel.isCurrentPlugin?.(id, candidate) === true,
  }
  const sessions = createIdentitySessions(database, { masterKey })
  const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
  const app = createHttpApp({
    version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
    security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
    rateLimiter: createRateLimiter(database, { secret: masterKey }),
    routes: [createSubmissionAnalysisPreviewRoute(fixtureKernel, gateway, storage, content), createSubmissionInsightsRoute(fixtureKernel, content)],
  })
  return {
    invoke: createSubmissionAnalysis(fixtureKernel, gateway, storage, content),
    get: (tag: string, authenticated = true) => app.fetch(new Request(`http://localhost/api/v1/submissions/${submissionId}/ai/insights`, {
      headers: { 'If-Match': tag, ...(authenticated && { Cookie: cookie }) },
    })),
    post: (tag: string, authenticated = true) => app.fetch(new Request(`http://localhost/api/v1/submissions/${submissionId}/ai/preview`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'If-Match': tag,
        ...(authenticated && { Cookie: cookie, 'X-WF-CSRF': csrfToken }) }, body: JSON.stringify({ kind: 'summary' }),
    })),
  }
}

function responseEtag(submissionId: string, revision: string) {
  return `"${createHash('sha256').update(JSON.stringify(['submission', submissionId, revision])).digest('hex')}"`
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each(['shared', 'assigned'] as const)(
  'authorizes analysis on the original publication and discards stale results (%s)', { timeout: 30_000 }, async mode => {
    await withTestDatabase(async ({ pool: authority }) => {
      if (mode === 'shared') await exercisePreview(authority, authority)
      else await withTestDatabase(async ({ pool }) => exercisePreview(pool, authority))
    })
  })

async function exercisePreview(pool: DatabasePool, authority: DatabasePool) {
  const identity = await seedSummaryOrganization(authority)
  const { tenantId, formId, userId } = identity
  let content: Pick<TenantContentReader, 'read'> | undefined
  if (pool !== authority) {
    await runCoreMigrations(pool)
    const [original] = await authority.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const workspaceId = v.string().parse(original?.workspace_id)
    await authority.query("UPDATE core.tenants SET db_target = 'dedicated:analysis-fixture' WHERE id = $1", [tenantId])
    await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
    await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspaceId, tenantId])
    await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'assigned-form','Assigned form','draft',$4,$5)`, [formId, tenantId, workspaceId, emptySchema('en'), userId])
    const target = identityDatabase(pool)
    content = { read: (id, _, run) => target.withTenant(id, run, { snapshot: true }) }
  }
  const fixture = await seedSummaryResponse(pool, identity, 4, false, false, undefined, authority)
  const { database, roleId, submissionId } = fixture
  const permissions = (grants: readonly string[]) => authority.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, grants])
  const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
  try {
    const finished = async function* () {
      yield { type: 'text', delta: '{"summary":"An invoice is needed."}' } as const
      yield { type: 'done' } as const
    }
    const chat = vi.fn<(scope: { tenantId: string }, input: AiChatRequest) => AsyncIterable<AiChunk>>(finished)
    const { invoke, post, get } = summaryPreview(kernel, { chat }, fixture, undefined, content)
    const etag = responseEtag(submissionId, '1')
    const request = { submissionId, etag, kind: 'summary' } as const
    const run = (input = request) => kernel.requests.run({ tenantId, actor: { kind: 'user', id: userId }, locale: 'en', requestId: 'analysis-fixture',
      now: new Date(), permissions: { tenant: new Set(), workspaces: new Map() } }, () => invoke(input, AbortSignal.timeout(10_000)))
    await permissions(['submissions:read'])
    await expect(run()).rejects.toMatchObject({ code: 'auth.forbidden' })
    await permissions(['ai:use'])
    await expect(run()).rejects.toMatchObject({ code: 'auth.forbidden' })
    expect(chat).not.toHaveBeenCalled()
    await permissions(['ai:use', 'submissions:read'])
    await expect(run()).resolves.toEqual({ kind: 'summary', data: { summary: 'An invoice is needed.' } })
    expect(chat).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ tenantId, requireResponsePrivacy: true }),
      expect.objectContaining({ responseData: { values: { story: 'Need an invoice' }, sensitive: [] } }))
    chat.mockImplementationOnce(async function* () {
      await permissions(['submissions:read'])
      yield* finished()
    })
    await expect(run()).rejects.toMatchObject({ code: 'auth.forbidden' })
    await permissions(['ai:use', 'submissions:read'])
    chat.mockImplementationOnce(async function* () {
      await pool.query('UPDATE core.submissions SET revision = revision + 1 WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId])
      yield* finished()
    })
    await expect(run()).rejects.toMatchObject({ code: 'conflict.stale' })
    await expect(run()).rejects.toMatchObject({ code: 'conflict.stale' })
    expect(chat).toHaveBeenCalledTimes(3)
    expect((await post(etag, false)).status).toBe(401)
    expect((await post(etag)).status).toBe(409)
    const preview = await post(responseEtag(submissionId, '2'))
    expect(preview.status).toBe(200)
    expect(preview.headers.get('cache-control')).toBe('no-store')
    expect(await preview.json()).toEqual({ kind: 'summary', data: { summary: 'An invoice is needed.' } })
    expect(await pool.query('SELECT "values" FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId]))
      .toEqual([{ values }])
    const currentTag = responseEtag(submissionId, '2')
    for (const [revision, summary, day] of [[null, 'Unknown revision', 1], ['1', 'Old revision', 2],
      ['2', 'Earlier summary', 3], ['2', 'Latest invoice summary', 4]] as const) {
      await pool.query(`
        INSERT INTO core.submission_insights (id, tenant_id, submission_id, kind, data, model, job_id, response_revision, created_at, content_revision)
        VALUES ($1,$2,$3,'summary',$4,'fixture',$5,$6,$7,$8)
      `, [newId('job'), tenantId, submissionId, { summary }, newId('job'), revision, new Date(Date.UTC(2026, 9, day)), revision === '2' ? '1' : null])
    }
    expect((await get(currentTag, false)).status).toBe(401)
    expect((await get(etag)).status).toBe(409)
    const current = await get(currentTag)
    expect(current.status).toBe(200)
    expect(current.headers.get('cache-control')).toBe('no-store')
    expect(await current.json()).toEqual([{ kind: 'summary', data: { summary: 'Latest invoice summary' } }])
    await permissions(['submissions:read'])
    expect((await get(currentTag)).status).toBe(403)
    await permissions(['ai:use'])
    expect((await get(currentTag)).status).toBe(403)
    await permissions(['ai:use', 'submissions:read'])
    await pool.query('UPDATE core.submissions SET "values" = $3 WHERE tenant_id = $1 AND id = $2',
      [tenantId, submissionId, { ...values, story: 'Need a revised invoice' }])
    const updated = await get(responseEtag(submissionId, '3'))
    expect(updated.status).toBe(200)
    expect(await updated.json()).toEqual([])
    if (content) {
      expect(await authority.query('SELECT id FROM core.submission_insights WHERE tenant_id = $1', [tenantId])).toEqual([])
      await authority.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1', [tenantId])
      expect((await get(responseEtag(submissionId, '3'))).status).toBe(404)
      expect((await post(responseEtag(submissionId, '3'))).status).toBe(404)
    }
  } finally { await kernel.stop() }
}

const referenceModel = process.env.WRONGFORM_AI_EVAL_REFERENCE_MODEL
test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1' && Boolean(referenceModel))(
  'previews a published summary and persists automatic analysis through the local Ollama provider', async () => {
    await withTestDatabase(async ({ pool }) => {
      const maxWords = 18
      const identity = await seedSummaryOrganization(pool)
      const { database, tenantId, roleId } = identity
      await pool.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2',
        [tenantId, roleId, ['ai:use', 'submissions:read']])
      await withLocalAiEval({ pool, database, tenantId, model: referenceModel, withPiiGuard: true }, async ({ kernel, gateway, digest }) => {
        if (!gateway || !digest) throw new Error('Expected the local reference model')
        const fixture = await seedSummaryResponse(pool, identity, maxWords, true)
        const { submissionId } = fixture
        const { post } = summaryPreview(kernel, gateway, fixture)
        const preview = await post(responseEtag(submissionId, '1'))
        if (!preview.ok) {
          const { code } = v.object({ code: v.string() }).parse(await preview.json())
          throw new Error(`The reference summary failed with HTTP ${preview.status} (${code})`)
        }
        expect(preview.status).toBe(200)
        expect(preview.headers.get('cache-control')).toBe('no-store')
        const { data: { summary } } = v.strictObject({
          kind: v.literal('summary'), data: v.strictObject({ summary: v.string().min(1) }),
        }).parse(await preview.json())
        expect(summary).toMatch(/\binvoice\b/i)
        expect(summary).not.toContain(values.ignored)
        const words = Array.from(new Intl.Segmenter('en', { granularity: 'word' }).segment(summary))
          .filter(part => part.isWordLike).length
        expect(words).toBeLessThanOrEqual(maxWords)
        expect(await pool.query('SELECT "values", revision::text AS revision FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId]))
          .toEqual([{ values, revision: '1' }])
        const jobs: unknown[] = []
        const subscription = registerSubmissionTextAnalysisRequests(kernel.events.consumers, {
          async send(_name, job, options) {
            jobs.push(job)
            return options.id ?? null
          },
        })
        const { event, processor } = await emitAnalysisFixture(kernel, fixture)
        expect(await processor.consume(subscription.id, event)).toBe('consumed')
        expect(jobs).toHaveLength(2)
        const fixtureKernel = { ...kernel, isCurrentPlugin: (id: string, candidate: string | null) => id === plugin && candidate === null }
        const run = createSubmissionTextAnalysisJob({ database, kernel: fixtureKernel, gateway })
        for (const job of jobs) await run(job, AbortSignal.timeout(40_000))
        expect(await pool.query(`
          SELECT i.kind, i.model, j.status
          FROM core.submission_insights i JOIN core.ai_jobs j ON j.tenant_id = i.tenant_id AND j.id = i.job_id
          WHERE i.tenant_id = $1 AND i.submission_id = $2 ORDER BY i.kind
        `, [tenantId, submissionId])).toEqual(['classification', 'summary'].map(kind => ({
          kind, model: referenceModel, status: 'completed',
        })))
      })
    })
  }, 180_000,
)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each([false, true])(
  'queues distinct text analysis and applies an opted-in label without invalidating the summary (%s)', async applyAsTag => {
  await withTestDatabase(async ({ pool, url }) => {
    const identity = await seedSummaryOrganization(pool)
    const fixture = await seedSummaryResponse(pool, identity, 8, true, applyAsTag)
    const { database, tenantId, submissionId } = fixture
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    const queue = new PostgresJobQueue(url, () => {})
    try {
      await queue.start()
      const field = { name: 'text', kind: 'field', version: 1, propsSchema: v.strictObject({}), exprType: 'string' }
      kernel.registries.fields.registerForReload(plugin, field)
      const fixtureKernel = { ...kernel, isCurrentPlugin: (id: string, candidate: string | null) => id === plugin && candidate === null }
      const subscription = registerSubmissionTextAnalysisRequests(kernel.events.consumers, {
        async send(name, job, options) {
          await queue.ensureQueue(name)
          return queue.send(name, job, options)
        },
      })
      const { event, processor } = await emitAnalysisFixture(kernel, fixture)
      expect(await processor.consume(subscription.id, event)).toBe('consumed')
      expect(await processor.consume(subscription.id, event)).toBe('duplicate')
      const queued = (await pool.query(`
        SELECT data FROM pgboss.job WHERE data ->> 'eventId' = $1 ORDER BY data ->> 'kind' DESC
      `, [event.id])).map(row => row.data)
      expect(queued).toEqual(['summary', 'classification'].map(kind => ({
        tenantId, submissionId, eventId: event.id, revision: '1', contentRevision: '1', kind,
      })))
      expect(JSON.stringify(queued)).not.toContain(values.story)
      const jobId = newId('aij')
      const classificationJob = newId('aij')
      const corrected = { ...values, story: 'Need a corrected invoice' }
      const chat = vi.fn(async function* (scope: { tenantId: string; requestId: string; requireResponsePrivacy?: boolean }, input: AiChatRequest): AsyncIterable<AiChunk> {
        expect(scope.tenantId).toBe(tenantId)
        expect(scope.requireResponsePrivacy).toBe(true)
        expect(input.responseData?.values).toEqual({ story: values.story })
        const classifying = input.feature === 'submission.classify'
        if (classifying && !applyAsTag) {
          await pool.query('UPDATE core.submissions SET "values" = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId, corrected])
        }
        await pool.query(`INSERT INTO core.ai_jobs (id, tenant_id, feature, request_id, provider, model, status, completed_at)
          VALUES ($1,$2,$3,$4,'fixture/chat','fixture-model','completed',now())`,
        [classifying ? classificationJob : jobId, tenantId, input.feature, scope.requestId])
        yield { type: 'text', delta: classifying ? '{"key":"billing","confidence":0.95}' : '{"summary":"An invoice is needed."}' }
        yield { type: 'done' }
      })
      const run = createSubmissionTextAnalysisJob({ database, kernel: fixtureKernel, gateway: { chat } })
      const signal = AbortSignal.timeout(10_000)
      if (applyAsTag) {
        await run(queued[1], signal)
        await run({ tenantId, submissionId, eventId: event.id, revision: '1', kind: 'summary' }, signal)
        expect(chat).toHaveBeenCalledTimes(1)
        await run(queued[0], signal)
      } else {
        await run(queued[0], signal)
        await run(queued[1], signal)
      }
      await run(queued[0], signal)
      await run(queued[1], signal)
      expect(chat).toHaveBeenCalledTimes(2)
      expect(await pool.query(`SELECT kind, data, job_id, content_revision::text AS content_revision, applied_by
        FROM core.submission_insights WHERE tenant_id = $1 AND submission_id = $2 ORDER BY kind`, [tenantId, submissionId]))
        .toEqual([
          ...(applyAsTag ? [{ kind: 'classification', data: { key: 'billing', confidence: 0.95 },
            job_id: classificationJob, content_revision: '1', applied_by: 'system' }] : []),
          { kind: 'summary', data: { summary: 'An invoice is needed.' }, job_id: jobId, content_revision: '1', applied_by: null },
        ])
      expect(await pool.query(`SELECT tags, "values", revision::text AS revision, content_revision::text AS content_revision
        FROM core.submissions WHERE tenant_id = $1 AND id = $2`, [tenantId, submissionId]))
        .toEqual([{ tags: applyAsTag ? ['billing'] : [], values: applyAsTag ? values : corrected,
          revision: '2', content_revision: applyAsTag ? '1' : '2' }])
      expect(await pool.query(`SELECT actor, data FROM core.submission_events WHERE tenant_id = $1 AND submission_id = $2 AND type = 'tagged'`, [tenantId, submissionId]))
        .toEqual(applyAsTag ? [{ actor: { type: 'system', id: null }, data: { added: ['billing'], removed: [] } }] : [])
    } finally {
      try { await queue.close() } finally { await kernel.stop() }
    }
  })
}, 30_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('uses verified selected file text for manual and automatic summaries', async () => {
  await withTestDatabase(async ({ pool }) => {
    const identity = await seedSummaryOrganization(pool)
    const { database, tenantId, roleId } = identity
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-summary-attachment-'))
    const storage = { name: 'local', driver: createLocalStorage(directory) }
    const text = 'Invoice is due on Monday.'
    const bytes = Buffer.from(text)
    const file = { fileId: newId('fil'), name: 'Private note.txt', size: bytes.length, mime: 'text/plain' }
    try {
      await withLocalAiEval({ pool, database, tenantId, model: referenceModel, withPiiGuard: Boolean(referenceModel) }, async ({ kernel, gateway }) => {
        if (referenceModel && !gateway) throw new Error('Expected the local reference model')
        const fixture = await seedSummaryResponse(pool, identity, 8, true, false, file)
        const { submissionId } = fixture
        const storageKey = `t/${tenantId}/2026/12/${file.fileId}`
        const sha256 = createHash('sha256').update(bytes).digest('hex')
        await storage.driver.put(storageKey, new Response(bytes).body ?? expect.unreachable(), { size: file.size, mime: file.mime })
        await pool.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id)
          VALUES ($1,$2,'local',$3,$4,$5,$6,$7,'clean','submission',$8)`, [file.fileId, tenantId, storageKey, file.name, file.mime, file.size, sha256, submissionId])
        await pool.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2',
          [tenantId, roleId, ['ai:use', 'submissions:read']])
        const definition = { name: 'file', kind: 'field', version: 1, propsSchema: v.strictObject({}), exprType: 'file' }
        kernel.registries.fields.registerForReload(plugin, definition)
        const chat = vi.fn(async function* (scope: { tenantId: string; requestId: string; unclassifiedDocumentText?: true },
          input: AiChatRequest): AsyncIterable<AiChunk> {
          expect(scope.unclassifiedDocumentText).toBe(true)
          const message = JSON.stringify(input.messages)
          expect(message).toContain(text)
          expect(message).not.toContain(file.name)
          expect(message).not.toContain(storageKey)
          expect(input.responseData?.values).toEqual({ story: values.story })
          if (gateway) {
            yield* gateway.chat(scope, input)
            return
          }
          await pool.query(`INSERT INTO core.ai_jobs (id,tenant_id,feature,request_id,provider,model,status,completed_at)
            VALUES ($1,$2,$3,$4,'fixture/chat','fixture-text','completed',now())`, [newId('aij'), tenantId, input.feature, scope.requestId])
          yield { type: 'text', delta: '{"summary":"Invoice due Monday."}' }
          yield { type: 'done' }
        })
        const { post } = summaryPreview(kernel, { chat }, fixture, storage)
        const signed = responseEtag(submissionId, '1')
        const manual = await post(signed)
        expect(manual.status).toBe(200)
        const summaryResult = v.object({ kind: v.literal('summary'), data: v.object({ summary: v.string() }) })
        expect(summaryResult.parse(await manual.json()).data.summary).toMatch(/\bMonday\b/i)
        const jobs: unknown[] = []
        const registered = registerSubmissionTextAnalysisRequests(kernel.events.consumers, {
          async send(_name, job, options) {
            if (job.kind === 'summary') jobs.push(job)
            return options.id ?? null
          },
        })
        const { event, processor } = await emitAnalysisFixture(kernel, fixture)
        expect(await processor.consume(registered.id, event)).toBe('consumed')
        expect(jobs).toHaveLength(1)
        const fixtureKernel = { ...kernel, isCurrentPlugin: (id: string, candidate: string | null) => id === plugin && candidate === null }
        await createSubmissionTextAnalysisJob({ database, kernel: fixtureKernel, gateway: { chat }, storage })(jobs[0], AbortSignal.timeout(10_000))
        const saved = await pool.query('SELECT kind, data FROM core.submission_insights WHERE tenant_id = $1 AND submission_id = $2', [tenantId, submissionId])
        expect(saved).toHaveLength(1)
        expect(summaryResult.parse(saved[0]).data.summary).toMatch(/\bMonday\b/i)
        await pool.query('UPDATE core.files SET sha256 = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, file.fileId, 'a'.repeat(64)])
        expect((await post(signed)).status).toBe(404)
        expect(chat).toHaveBeenCalledTimes(2)
      })
    } finally { await rm(directory, { force: true, recursive: true }) }
  })
}, 90_000)
