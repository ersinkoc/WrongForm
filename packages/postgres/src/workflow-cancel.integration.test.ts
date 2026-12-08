import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import {
  createHttpApp, createResponseWorkflowRoutes, createSessionAuthenticator, createWorkflowRuntime, createWorkflowTaskDecisionRoute,
} from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each([
  { target: 'closed', status: 'closed' },
  { target: 'retired', status: 'new' },
])('cancels a permitted workflow once and handles the $target response status atomically', async ({ target, status }) => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 29)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const versionId = newId('fv')
    const responseId = newId('sub')
    const workflowId = newId('wfl')
    const runId = newId('wfr')
    const taskId = newId('wft')
    const [member] = await pool.query('SELECT user_id AS id FROM core.memberships WHERE tenant_id = $1 AND role_id = $2', [tenantId, roleId])
    if (typeof member?.id !== 'string') expect.unreachable('Expected fixture member')
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'test')`, [versionId, tenantId, formId, emptySchema('en')])
    await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, "values", meta)
      VALUES ($1,$2,$3,$4,1,'{}','{}')`, [responseId, tenantId, formId, versionId])
    const definition = {
      version: 1, start: 'st_approval', trigger: { kind: 'manual' },
      steps: { st_approval: { id: 'st_approval', type: 'workflow-core-steps/approval', name: { en: 'Approval' }, config: {},
        transitions: [{ on: '*', to: '$end' }] } },
      settings: { allowCancel: true, endStatus: { cancelled: target }, tracking: { enabled: false, showSteps: 'none' } },
    }
    await pool.query("INSERT INTO core.workflows (id, tenant_id, form_id, name, draft) VALUES ($1,$2,$3,'Fixture',$4::jsonb)",
      [workflowId, tenantId, formId, definition])
    await pool.query(`INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by)
      VALUES ($1,$2,1,$3::jsonb,'test')`, [tenantId, workflowId, definition])
    const enteredAt = new Date().toISOString()
    const history = [{ stepId: 'st_previous', tokenId: 'tok_1', outcome: 'done', at: enteredAt,
      data: { privateNote: 'Do not show' }, actor: { kind: 'user', id: member.id } }]
    const runState = { tokens: [{ id: 'tok_2', stepId: 'st_approval', status: 'waiting', enteredAt }], history, forks: [], vars: {}, entries: 2 }
    await pool.query(`INSERT INTO core.workflow_runs (id, tenant_id, workflow_id, workflow_version, submission_id, trigger_key, status, state)
      VALUES ($1,$2,$3,1,$4,'fixture','waiting',$5::jsonb)`, [runId, tenantId, workflowId, responseId, runState])
    await pool.query(`INSERT INTO core.workflow_tasks (id, tenant_id, run_id, token_id, step_id, kind, assignee_type, assignee_id, spec)
      VALUES ($1,$2,$3,'tok_2','st_approval','approval','user',$4,$5::jsonb)`, [taskId, tenantId, runId, member.id,
      { title: { en: 'Approval' }, allowedDecisions: ['approved'] }])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const outbox = kernel.events.outbox ?? expect.unreachable('Expected an outbox')
      const authorization = kernel.authorization ?? expect.unreachable('Expected tenant authorization')
      const unused = (): never => expect.unreachable('A cancelled token should not invoke its step')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions: createIdentitySessions(database, { masterKey }),
          resolvePermissions: authorization.resolvePermissions }) },
        routes: [...createResponseWorkflowRoutes(kernel), createWorkflowTaskDecisionRoute(kernel, unused)],
      })
      const post = (path: string, body: object) => app.fetch(new Request('http://127.0.0.1' + path, { method: 'POST',
        headers: { cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))
      const cancel = () => post(`/api/v1/workflow-runs/${runId}/cancel`, {})
      const timeline = () => app.fetch(new Request(`http://127.0.0.1/api/v1/workflow-runs/${runId}`, { headers: { cookie } }))
      expect((await timeline()).status).toBe(403)
      expect((await cancel()).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read','workflows:manage'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      expect(await (await timeline()).json()).toEqual({
        history: [{ stepId: 'st_previous', tokenId: 'tok_1', outcome: 'done', at: enteredAt, name: { en: 'st_previous' } }],
        active: [{ stepId: 'st_approval', tokenId: 'tok_2', status: 'waiting', at: enteredAt, name: { en: 'Approval' } }],
      })
      const attempts = await Promise.all([cancel(), cancel()])
      expect(attempts.map(result => result.status)).toEqual([202, 202])
      expect((await post(`/api/v1/tasks/${taskId}/complete`, { decision: 'approved' })).status).toBe(409)
      const pending = await pool.query('SELECT input_key AS key FROM core.workflow_run_inputs WHERE tenant_id = $1 AND run_id = $2', [tenantId, runId])
      expect(pending).toEqual([{ key: 'cancel' }])
      const worker = createWorkflowRuntime({ outbox, registries: kernel.registries, assign: unused, invoke: unused })
      await worker({ kind: 'advance', tenantId, runId, eventId: newId('evt'), occurredAt: enteredAt, inputKey: 'cancel' }, new AbortController().signal)
      expect(await pool.query("SELECT status, state -> 'history' AS history FROM core.workflow_runs WHERE tenant_id = $1 AND id = $2", [tenantId, runId]))
        .toEqual([{ status: 'cancelled', history }])
      expect(await pool.query('SELECT status, decision FROM core.workflow_tasks WHERE tenant_id = $1 AND id = $2', [tenantId, taskId]))
        .toEqual([{ status: 'cancelled', decision: null }])
      expect(await pool.query('SELECT status FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, responseId]))
        .toEqual([{ status }])
      expect(await pool.query("SELECT payload -> 'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'workflow.run.status_not_applied'", [tenantId]))
        .toEqual(target === status ? [] : [{ data: { submissionId: responseId, status: target } }])
      expect((await cancel()).status).toBe(202)
    } finally { await kernel.stop() }
  })
})
