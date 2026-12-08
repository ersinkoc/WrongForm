import { v } from '@oxog/vld'
import { createOpaqueToken, createRateLimiter, createWrongformKernel, digestOpaqueToken, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createWorkflowActionRoutes, enqueueWorkflowInput } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('external approval GET is read-only and concurrent browser posts consume one task', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 59)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, masterKey)
    const versionId = newId('fv')
    const workflowId = newId('wfl')
    const currentVersion = newId('fv')
    const base = emptySchema('en')
    const fields = ['amount', 'email', 'reclassified', 'unused', 'attachment'].map(key => ({
      id: newId('nd'), key, kind: 'field', type: key === 'attachment' ? 'core-fields/file' : 'core-fields/text',
      typeVersion: 1, props: {}, label: { en: key === 'amount' ? 'Amount' : key }, sensitive: key === 'email', layout: { span: 12 },
    }))
    const schema = (current: boolean) => ({
      ...base, pages: base.pages.map(page => ({ ...page, children: fields.map(field => field.id) })),
      nodes: Object.fromEntries(fields.map(field => [field.id, { ...field, sensitive: field.sensitive || (current && field.key === 'reclassified') }])),
    })
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'test'), ($5,$2,$3,2,$6::jsonb,'current','{}',0,'test')`,
    [versionId, tenantId, formId, schema(false), currentVersion, schema(true)])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, currentVersion])
    const definition = {
      version: 1, start: 'st_approval', trigger: { kind: 'manual' },
      steps: { st_approval: { id: 'st_approval', type: 'workflow-core-steps/approval', name: { en: 'Review' },
        config: {}, transitions: [{ on: '*', to: '$end' }] } }, settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
    }
    await pool.query("INSERT INTO core.workflows (id, tenant_id, form_id, name, draft) VALUES ($1,$2,$3,'Review',$4::jsonb)",
      [workflowId, tenantId, formId, definition])
    await pool.query(`INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by)
      VALUES ($1,$2,1,$3::jsonb,'test')`, [tenantId, workflowId, definition])
    await pool.query("UPDATE core.workflows SET status = 'published', current_version = 1 WHERE tenant_id = $1 AND id = $2", [tenantId, workflowId])
    async function fixture(number: number, validity: string) {
      const submissionId = newId('sub')
      const runId = newId('wfr')
      const taskId = newId('wft')
      const token = createOpaqueToken()
      await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, "values", meta)
        VALUES ($1,$2,$3,$4,$5,$6::jsonb,'{}')`, [submissionId, tenantId, formId, versionId, number,
        { amount: 125, email: 'private@example.test', reclassified: 'recently sensitive', unused: 'unselected text',
          attachment: 'private-file-reference' }])
      const state = { tokens: [{ stepId: 'st_approval', status: 'waiting', id: 'tok_1', enteredAt: new Date().toISOString() }],
        forks: [], history: [], entries: 1, vars: {} }
      await pool.query(`INSERT INTO core.workflow_runs (id, tenant_id, workflow_id, workflow_version, submission_id, trigger_key, status, state)
        VALUES ($1,$2,$3,1,$4,$4,'waiting',$5::jsonb)`, [runId, tenantId, workflowId, submissionId, state])
      const spec = { title: { en: 'Review this request' }, summaryKeys: ['amount', 'email', 'reclassified', 'attachment'], allowedDecisions: ['approved', 'rejected'], form: { requireComment: 'onReject' } }
      await pool.query(`INSERT INTO core.workflow_tasks (id, tenant_id, run_id, token_id, step_id, kind, assignee_type, assignee_id, spec,
        action_token_hash, action_token_expires_at)
        VALUES ($1,$2,$3,'tok_1','st_approval','approval','email','external@example.test',$4::jsonb,$5,now() + $6::interval)`,
      [taskId, tenantId, runId, spec, digestOpaqueToken(token), validity])
      return { token, runId, taskId }
    }
    const active = await fixture(1, '1 hour')
    const expired = await fixture(2, '-1 second')
    const cancelled = await fixture(3, '1 hour')
    await database.withTenant(tenantId, tx => enqueueWorkflowInput(tx, { tenantId, runId: cancelled.runId }, 'cancel', {
      occurredAt: new Date().toISOString(), input: { kind: 'cancel', actor: { kind: 'system' } },
    }))
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const invoke = vi.fn<Parameters<typeof createWorkflowActionRoutes>[3]>(async input => {
        expect(input.work.kind).toBe('task')
        expect(input.token.id).toBe('tok_1')
        return { complete: { outcome: 'approved' } }
      })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests }, rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: createWorkflowActionRoutes(database, kernel, masterKey, invoke),
      })
      const origin = 'https://forms.example.test'
      const url = (token: string) => origin + '/api/public/v1/actions/' + token
      const get = (token: string) => app.fetch(new Request(url(token)))
      const submit = (body: object, source = origin) => app.fetch(new Request(url(active.token), {
        method: 'POST', headers: { origin: source, 'content-type': 'application/json' }, body: JSON.stringify(body),
      }))
      expect((await get(expired.token)).status).toBe(404)
      expect((await get(cancelled.token)).status).toBe(404)
      expect((await get(createOpaqueToken())).status).toBe(404)
      const loaded = await get(active.token)
      expect(loaded.status).toBe(200)
      expect(loaded.headers.get('cache-control')).toBe('no-store')
      expect(loaded.headers.get('referrer-policy')).toBe('no-referrer')
      const content = await loaded.text()
      for (const hidden of ['private@example.test', 'external@example.test', 'recently sensitive', 'unselected text', 'private-file-reference']) {
        expect(content).not.toContain(hidden)
      }
      expect(v.object({ summary: v.array(v.unknown()) }).parse(JSON.parse(content)).summary).toHaveLength(1)
      const link = v.object({ csrf: v.string() }).parse(JSON.parse(content))
      expect(JSON.parse(content)).toMatchObject({ title: { en: 'Review this request' }, number: 1,
        decisions: ['approved', 'rejected'], requireComment: 'onReject', summary: [{ label: { en: 'Amount' }, value: 125 }] })
      expect((await get(active.token)).status).toBe(200)
      expect(invoke).not.toHaveBeenCalled()
      expect(await pool.query('SELECT status, decision FROM core.workflow_tasks WHERE tenant_id = $1 AND id = $2', [tenantId, active.taskId]))
        .toEqual([{ status: 'open', decision: null }])
      expect((await submit({ ...link, decision: 'approved' }, 'https://outside.example.test')).status).toBe(403)
      expect((await submit({ csrf: createOpaqueToken(), decision: 'approved' })).status).toBe(403)
      expect((await submit({ ...link, decision: 'rejected' })).status).toBe(422)
      const writes = await Promise.all([submit({ ...link, decision: 'approved' }), submit({ ...link, decision: 'approved' })])
      expect(writes.map(result => result.status).sort()).toEqual([204, 404])
      expect(invoke).toHaveBeenCalledOnce()
      expect((await get(active.token)).status).toBe(404)
      expect(await pool.query('SELECT status, decision FROM core.workflow_tasks WHERE tenant_id = $1 AND id = $2', [tenantId, active.taskId]))
        .toEqual([{ status: 'completed', decision: 'approved' }])
      expect(await pool.query("SELECT input_key FROM core.workflow_run_inputs WHERE tenant_id = $1 AND run_id = $2", [tenantId, active.runId]))
        .toEqual([{ input_key: 'task:tok_1' }])
    } finally { await kernel.stop() }
  })
}, 20_000)
