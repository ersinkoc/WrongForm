import { v } from '@oxog/vld'
import { createWrongformKernel, emptySchema, EventProcessor, newId, Outbox, runCoreMigrations } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import { createSubmissionTextAnalysisJob, registerSubmissionTextAnalysisRequests } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('stores automatic text insights only in the current assigned database', { timeout: 25_000 }, async () => {
  await withTestDatabase(async ({ pool: source }) => withTestDatabase(async ({ pool: target, url }) => {
    await Promise.all([runCoreMigrations(source), runCoreMigrations(target)])
    const { database: primary, tenantId, formId } = await seedRealtimeForm(source, Buffer.alloc(32, 63))
    const [original] = await source.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const workspace = v.string().parse(original?.workspace_id)
    const reference = 'submission-analysis'
    const assign = (value: string) => source.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, value])
    await assign('dedicated:' + reference)
    await target.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
    await target.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
    await target.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspace, tenantId])
    const version = newId('fv')
    const submission = newId('sub')
    const nodeId = newId('nd')
    const plugin = 'analysis-fixture'
    const empty = emptySchema('en')
    const schema = {
      ...empty, pages: empty.pages.map(page => ({ ...page, children: [nodeId] })),
      nodes: { [nodeId]: { id: nodeId, kind: 'field', type: plugin + '/text', typeVersion: 1, props: {}, layout: { span: 12 }, key: 'story' } },
      settings: { ...empty.settings, ai: {
        summarize: { autoRun: true, sources: ['story'], maxWords: 8 },
        classify: { autoRun: true, sources: ['story'], applyAsTag: true, labels: [{ key: 'billing', description: 'Invoice requests' }] },
      } },
    }
    await target.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'assigned-form','Assigned form','published',$4,'fixture')`, [formId, tenantId, workspace, schema])
    await target.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($1,$2,$3,1,$4,'fixture',$5,0,'fixture')`, [version, tenantId, formId, schema, { [plugin]: '0.1.0' }])
    const values = { story: 'Need an invoice', internal: 'Excluded fixture value' }
    await target.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,values,meta)
      VALUES ($1,$2,$3,$4,1,$5,'{}')`, [submission, tenantId, formId, version, values])
    await source.query("INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status) VALUES ($1,'0.1.0','core','{}','installed')", [plugin])
    await source.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, plugin])
    const database = identityDatabase(target)
    const core = await createWrongformKernel({ directory: process.cwd(), database: primary, plugins: [], hookLogger: { warn() {}, error() {} } })
    const queue = new PostgresJobQueue(url, () => expect.unreachable('Assigned AI queue failed'))
    const queueName = 'core.ai.analyzeSubmissionText'
    try {
      await queue.start()
      await queue.ensureQueue(queueName)
      const text = { name: 'text', kind: 'field', version: 1, propsSchema: v.strictObject({}), exprType: 'string' }
      core.registries.fields.registerForReload(plugin, text)
      const kernel = { ...core, isCurrentPlugin: (id: string, candidate: string | null) => id === plugin && candidate === null }
      const events = new Outbox(database, kernel.events.catalog)
      const event = await events.transaction({ tenantId, actor: { kind: 'system' }, now: new Date(), requestId: 'assigned-analysis' },
        tx => tx.emit('submission.created', { formId, versionId: version, number: 1, values, meta: {} }, { subject: { type: 'submission', id: submission } }))
      const consumer = registerSubmissionTextAnalysisRequests(kernel.events.consumers, {
        async send() { return expect.unreachable('The assigned event used the primary queue') },
      })
      const processor = new EventProcessor(events, kernel.events.consumers, undefined, primary, queue)
      expect(await processor.consume(consumer.id, event)).toBe('consumed')
      expect(await processor.consume(consumer.id, event)).toBe('duplicate')
      const jobs = await target.query(`SELECT data FROM pgboss.job WHERE name = $1 AND data->>'eventId' = $2 ORDER BY data->>'kind'`,
        [queueName, event.id])
      expect(jobs.map(row => row.data)).toEqual(['classification', 'summary'].map(kind => ({
        tenantId, submissionId: submission, eventId: event.id, kind, revision: '1', contentRevision: '1',
      })))
      const classification = jobs[0]?.data
      const summary = jobs[1]?.data
      let move = false
      const chat = vi.fn(async function* (scope: { tenantId: string; requestId: string; requireResponsePrivacy?: boolean }, input: AiChatRequest): AsyncIterable<AiChunk> {
        expect(scope.tenantId).toBe(tenantId)
        expect(scope.requireResponsePrivacy).toBe(true)
        expect(input.responseData?.values).toEqual({ story: values.story })
        if (move) await assign('shared')
        await source.query(`INSERT INTO core.ai_jobs (id,tenant_id,feature,request_id,provider,model,status,completed_at)
          VALUES ($1,$2,$3,$4,'fixture/chat','fixture-text','completed',now())`, [newId('aij'), tenantId, input.feature, scope.requestId])
        yield { type: 'text', delta: input.feature === 'submission.classify' ? '{"key":"billing","confidence":0.95}' : '{"summary":"Invoice needed."}' }
        yield { type: 'done' }
      })
      const run = createSubmissionTextAnalysisJob({ database, kernel, gateway: { chat }, assignment: { primary, tenantId, reference } })
      const signal = AbortSignal.timeout(10_000)
      const insights = () => target.query('SELECT kind,model FROM core.submission_insights WHERE tenant_id = $1 ORDER BY kind', [tenantId])
      await run(classification, signal)
      expect(await insights()).toEqual([{ kind: 'classification', model: 'fixture-text' }])
      expect(await target.query('SELECT tags FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, submission])).toEqual([{ tags: ['billing'] }])
      move = true
      await run(summary, signal)
      expect(await insights()).toEqual([{ kind: 'classification', model: 'fixture-text' }])
      await assign('dedicated:' + reference)
      move = false
      await run(summary, signal)
      await run(summary, signal)
      await run(classification, signal)
      expect(chat).toHaveBeenCalledTimes(3)
      expect(await insights()).toEqual([{ kind: 'classification', model: 'fixture-text' }, { kind: 'summary', model: 'fixture-text' }])
      expect(await target.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'submission.tagged'", [tenantId])).toHaveLength(1)
      expect(await source.query('SELECT id FROM core.submission_insights WHERE tenant_id = $1', [tenantId])).toEqual([])
    } finally { try { await queue.close() } finally { await core.stop() } }
  }))
})
