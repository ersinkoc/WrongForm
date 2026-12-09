import { v } from '@oxog/vld'
import { createWrongformKernel, emptySchema, EventProcessor, newId, Outbox, runCoreMigrations } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk, DatabasePool } from '@wrongform/kernel'
import { createWorkflowClassificationJob, createWorkflowRuntime, planWorkflowClassification, registerWorkflowClassificationRequests } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each(['shared', 'assigned'] as const)(
  'classifies a pinned workflow response on the %s database', { timeout: 35_000 }, async mode => {
    await withTestDatabase(async ({ pool: source }) => {
      if (mode === 'shared') await exerciseClassification(source, source)
      else await withTestDatabase(async ({ pool, url }) => exerciseClassification(pool, source, url))
    })
  })

async function exerciseClassification(pool: DatabasePool, source: DatabasePool, assignedUrl?: string) {
  await runCoreMigrations(source)
  const { database: primary, tenantId, formId, roleId } = await seedRealtimeForm(source, Buffer.alloc(32, 63))
  const reference = 'workflow-classification'
  const assignment = assignedUrl ? { primary, tenantId, reference } : undefined
  const assign = (target: string) => source.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, target])
  if (assignment) {
    await runCoreMigrations(pool)
    const [original] = await source.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const workspace = v.string().parse(original?.workspace_id)
    await assign('dedicated:' + reference)
    await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
    await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspace, tenantId])
    await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'assigned-form','Assigned form','published',$4,'fixture')`, [formId, tenantId, workspace, emptySchema('en')])
  }
  const database = assignment ? identityDatabase(pool) : primary
  const [existing] = await source.query('SELECT user_id AS id FROM core.memberships WHERE tenant_id = $1 AND role_id = $2', [tenantId, roleId])
  if (typeof existing?.id !== 'string') expect.unreachable('Expected fixture member')
  const userId = existing.id
  const plugin = 'classification-field-fixture'
  const nodeId = newId('nd')
  const versionId = newId('fv')
  const responseId = newId('sub')
  const workflowId = newId('wfl')
  await source.query("UPDATE core.roles SET permissions = array_cat(permissions, ARRAY['submissions:read', 'workflows:manage', 'ai:use']) WHERE tenant_id = $1 AND id = $2",
    [tenantId, roleId])
  await source.query("INSERT INTO core.plugin_installations (plugin_id,version,status,trust,manifest) VALUES ($1,'0.1.0','installed','core','{}')", [plugin])
  await source.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, plugin])
  const form = emptySchema('en')
  const publication = {
    ...form, pages: form.pages.map(page => ({ ...page, children: [nodeId] })),
    nodes: { [nodeId]: { id: nodeId, key: 'story', kind: 'field', type: plugin + '/text', typeVersion: 1, props: {}, layout: { span: 12 } } },
    settings: { ...form.settings, ai: { classify: { autoRun: false, applyAsTag: false, sources: ['story'],
      labels: [{ key: 'billing', description: 'Billing inquiries' }] } } },
  }
  await pool.query(`
    INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
    VALUES ($1,$2,$3,1,$4::jsonb,'fixture',$5::jsonb,0,$6)
  `, [versionId, tenantId, formId, publication, { [plugin]: '0.1.0' }, userId])
  await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
  await pool.query(`
    INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, "values", meta)
    VALUES ($1,$2,$3,$4,1,'{"story":"Invoice fixture","unselected":"Ignore fixture"}','{}')
  `, [responseId, tenantId, formId, versionId])
  const definition = {
    version: 1, start: 'st_classify', trigger: { kind: 'manual' },
    steps: { st_classify: { id: 'st_classify', type: 'workflow-core-steps/ai-classify', name: { en: 'Categorize' }, config: {},
      transitions: [{ on: '*', to: '$end' }] } }, settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
  }
  await pool.query("INSERT INTO core.workflows (id, tenant_id, form_id, name, draft) VALUES ($1,$2,$3,'Fixture',$4::jsonb)", [workflowId, tenantId, formId, definition])
  await pool.query('INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by) VALUES ($1,$2,1,$3::jsonb,$4)',
    [tenantId, workflowId, definition, userId])
  await pool.query("UPDATE core.workflows SET status = 'published', current_version = 1 WHERE tenant_id = $1 AND id = $2", [tenantId, workflowId])
  const kernel = await createWrongformKernel({ directory: process.cwd(), database: primary, plugins: [], hookLogger: { warn() {}, error() {} } })
  const queue = assignedUrl ? new PostgresJobQueue(assignedUrl, () => expect.unreachable('Assigned classification queue failed')) : undefined
  try {
    const outbox = new Outbox(database, kernel.events.catalog)
    const queueName = 'core.workflow.classification'
    const producer = queue && registerWorkflowClassificationRequests(kernel.events.consumers, {
      async send() { return expect.unreachable('The assigned workflow event used the primary queue') },
    })
    const processor = producer && new EventProcessor(outbox, kernel.events.consumers, undefined, primary, queue)
    if (queue) { await queue.start(); await queue.ensureQueue(queueName) }
    const field = { name: 'text', kind: 'field', version: 1, propsSchema: v.strictObject({}), exprType: 'string' }
    kernel.registries.fields.registerForReload(plugin, field)
    const fixtureKernel = { ...kernel, isCurrentPlugin: (id: string, candidate: string | null) => id === plugin && candidate === null }
    let changeDuringModel = false
    let unknownLabel = false
    let moveDuringModel = false
    const chat = vi.fn(async function* (scope: { tenantId: string; requireResponsePrivacy?: boolean }, input: AiChatRequest): AsyncIterable<AiChunk> {
      expect(scope.tenantId).toBe(tenantId)
      expect(scope.requireResponsePrivacy).toBe(true)
      expect(input.feature).toBe('submission.classify')
      expect(input.responseData?.values).toEqual({ story: 'Invoice fixture' })
      if (moveDuringModel) await assign('shared')
      if (changeDuringModel) await pool.query(`UPDATE core.submissions SET "values" = '{"story":"Corrected"}' WHERE tenant_id = $1 AND id = $2`, [tenantId, responseId])
      yield { type: 'text', delta: JSON.stringify({ key: unknownLabel ? 'unknown' : 'billing', confidence: 0.95 }) }
      yield { type: 'done' }
    })
    const classify = createWorkflowClassificationJob(database, fixtureKernel, { chat }, assignment)
    const runtime = createWorkflowRuntime({ outbox, registries: kernel.registries,
      ...(assignment && { requiredAssignment: assignment }), assign: async () => [],
      async invoke(input) { return { complete: { outcome: await planWorkflowClassification(input) ?? 'failed' } } },
    })
    const now = new Date().toISOString()
    const state = { tokens: [{ id: 'tok_1', stepId: 'st_classify', status: 'active', enteredAt: now }], history: [], forks: [], vars: {}, entries: 1 }
    for (const reason of ['model', 'moved', 'unknown label', 'edited', 'cached', 'cancelled'] as const) {
      if (reason === 'moved' && !assignment) continue
      const runId = newId('wfr')
      await pool.query(`
        INSERT INTO core.workflow_runs (id, tenant_id, workflow_id, workflow_version, submission_id, trigger_key, status, state)
        VALUES ($1,$2,$3,1,$4,$5,'running',$6::jsonb)
      `, [runId, tenantId, workflowId, responseId, reason, state])
      const work = { kind: 'step', tenantId, runId, eventId: newId('evt'), occurredAt: now, tokenId: 'tok_1', stepId: 'st_classify' } as const
      const signal = AbortSignal.timeout(10_000)
      await runtime(work, signal)
      await runtime(work, signal)
      const jobs = await pool.query('SELECT id FROM core.workflow_classification_requests WHERE tenant_id = $1 AND run_id = $2', [tenantId, runId])
      expect(jobs).toHaveLength(1)
      const requestId = v.string().parse(jobs[0]?.id)
      changeDuringModel = reason === 'edited'
      unknownLabel = reason === 'unknown label'
      moveDuringModel = reason === 'moved'
      if (reason === 'cached') {
        const insightJob = newId('aij')
        await source.query(`
          INSERT INTO core.ai_jobs (id, tenant_id, feature, request_id, provider, model, status, completed_at)
          VALUES ($1,$2,'submission.classify',$3,'fixture/chat','fixture-model','completed',now())
        `, [insightJob, tenantId, newId('req')])
        await pool.query(`
          INSERT INTO core.submission_insights (id, tenant_id, submission_id, kind, data, model, job_id, response_revision, content_revision)
          SELECT $1,$2,s.id,'classification','{"key":"billing","confidence":0.95}','fixture-model',$4,s.revision,s.content_revision
          FROM core.submissions s WHERE s.tenant_id = $2 AND s.id = $3
        `, [newId('evt'), tenantId, responseId, insightJob])
      }
      if (reason === 'cancelled') await pool.query("UPDATE core.workflow_runs SET status = 'cancelled' WHERE tenant_id = $1 AND id = $2", [tenantId, runId])
      const job = { tenantId, runId, tokenId: 'tok_1', requestId }
      if (producer && processor) {
        const [event] = await pool.query(`SELECT payload FROM core.outbox WHERE tenant_id = $1
          AND type = 'core.workflow.classification_requested' AND payload #>> '{subject,id}' = $2`, [tenantId, requestId])
        expect(await processor.consume(producer.id, event?.payload)).toBe('consumed')
        expect(await processor.consume(producer.id, event?.payload)).toBe('duplicate')
        expect(await pool.query("SELECT data FROM pgboss.job WHERE name = $1 AND data->>'requestId' = $2", [queueName, requestId]))
          .toEqual([{ data: job }])
      }
      const results = () => pool.query(`
        SELECT input #>> '{input,result,complete,outcome}' AS result FROM core.workflow_run_inputs
        WHERE tenant_id = $1 AND run_id = $2 AND input_key = 'enter:tok_1'
      `, [tenantId, runId])
      await classify(job, signal)
      if (reason === 'moved') {
        expect(await results()).toEqual([])
        moveDuringModel = false
        await assign('dedicated:' + reference)
        await classify(job, signal)
      }
      await classify(job, signal)
      expect(await results(), reason).toEqual(reason === 'cancelled' ? [] :
        [{ result: ['model', 'cached', 'moved'].includes(reason) ? 'billing' : 'failed' }])
    }
    expect(chat).toHaveBeenCalledTimes(assignment ? 5 : 3)
    expect(await pool.query('SELECT count(*)::int AS count FROM core.submission_insights WHERE tenant_id = $1', [tenantId])).toEqual([{ count: 1 }])
    if (assignment) expect(await source.query('SELECT input_key FROM core.workflow_run_inputs WHERE tenant_id = $1', [tenantId])).toEqual([])
  } finally { try { await queue?.close() } finally { await kernel.stop() } }
}
