import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { advanceWorkflowRun, createHttpApp, createSessionAuthenticator, createWorkflowAnalyticsRoutes } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('reports measured workflow durations, SLA and current backlog under workspace authorization', { timeout: 25_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 127)
    const { database, tenantId, formId, roleId, cookie } = await seedRealtimeForm(pool, masterKey)
    const workflowId = newId('wfl')
    const foreignWorkflow = newId('wfl')
    const foreignTenant = newId('tnt')
    const foreignWorkspace = newId('ws')
    const foreignForm = newId('frm')
    const [active, legacy, backlog] = [newId('wfr'), newId('wfr'), newId('wfr')]
    const actor = newId('usr')
    const now = Date.now()
    const offset = (minutes: number) => new Date(now + minutes * 60_000).toISOString()
    const step = (id: string, type: string, name: string) => ({
      id, type, name: { en: name }, config: {}, transitions: [{ on: 'done', to: '$end' }],
    })
    const definition = {
      version: 1, start: 'st_review', trigger: { kind: 'manual' }, settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
      steps: { st_review: step('st_review', 'workflow-core-steps/approval', 'Review application'),
        st_notify: step('st_notify', 'workflow-core-steps/email', 'Send result') },
    }
    await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1,'other-flow','Other','active','realtime-test')", [foreignTenant])
    await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,'Other')", [foreignWorkspace, foreignTenant])
    await pool.query(`
      INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
      SELECT $3,$4,$5,'Other form','other-flow',status,draft_schema,created_by FROM core.forms WHERE tenant_id = $1 AND id = $2
    `, [tenantId, formId, foreignForm, foreignTenant, foreignWorkspace])
    await pool.query(`
      INSERT INTO core.workflows (id, tenant_id, form_id, name, draft) VALUES
        ($1,$2,$3,'Application review',$4::jsonb), ($5,$6,$7,'Other review',$4::jsonb)
    `, [workflowId, tenantId, formId, definition, foreignWorkflow, foreignTenant, foreignForm])
    await pool.query(`
      INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by)
      VALUES ($1,$2,1,$3::jsonb,$4), ($1,$2,2,$3::jsonb,$4)
    `, [tenantId, workflowId, definition, actor])
    await pool.query("UPDATE core.workflows SET status = 'published', current_version = 2 WHERE tenant_id = $1 AND id = $2", [tenantId, workflowId])
    const initial = { tokens: [], forks: [], history: [], entries: 0, vars: {} }
    const review = { id: 'tok_1', stepId: 'st_review', status: 'active', enteredAt: offset(-60) } as const
    const history = [
      { stepId: 'st_review', tokenId: 'tok_1', outcome: 'done', at: offset(-180) },
      { stepId: 'st_notify', tokenId: 'tok_2', outcome: 'done', at: offset(-179) },
    ]
    const waiting = [30, 180, 1_500].map((minutes, index) => ({
      id: 'tok_' + (index + 1), stepId: 'st_review', status: 'waiting', enteredAt: offset(-minutes),
    }))
    await pool.query(`
      INSERT INTO core.workflow_runs (id, tenant_id, workflow_id, workflow_version, submission_id, trigger_key, status, state, started_at, completed_at)
      VALUES ($1,$4,$5,2,'sub_fixture','active','running',$6::jsonb,$9,NULL),
             ($2,$4,$5,2,'sub_fixture','legacy','completed',$7::jsonb,$10,$11),
             ($3,$4,$5,2,'sub_fixture','backlog','waiting',$8::jsonb,$9,NULL)
    `, [active, legacy, backlog, tenantId, workflowId,
      { ...initial, tokens: [review], entries: 1 },
      { ...initial, history, outcome: 'completed', entries: 2 },
      { ...initial, tokens: waiting, entries: 3 },
      offset(-60), offset(-200), offset(-179)])
    const ended = offset(-50)
    await pool.query(`
      INSERT INTO core.workflow_run_inputs (tenant_id, run_id, input_key, input) VALUES ($1,$2,'complete',$3::jsonb)
    `, [tenantId, active, { occurredAt: ended, input: { kind: 'stepResult', tokenId: review.id, result: { complete: { outcome: 'done' } } } }])
    expect(await database.withTenant(tenantId, tx => advanceWorkflowRun(tx, { tenantId, runId: active }, {
      evaluate: () => true, persist: async () => {},
    }))).toBe(true)
    const [advanced] = await pool.query('SELECT step_started_at FROM core.workflow_runs WHERE tenant_id = $1 AND id = $2', [tenantId, active])
    expect(advanced?.step_started_at).toEqual({ tok_1: review.enteredAt })
    await pool.query(`
      INSERT INTO core.workflow_tasks (id,tenant_id,run_id,token_id,step_id,kind,assignee_type,assignee_id,status,spec,decision,due_at,completed_at)
      VALUES ($1,$5,$6,'tok_1','st_review','approval','user',$8,'completed','{}','approved',$9,$10),
             ($2,$5,$6,'tok_2','st_review','approval','user',$8,'completed','{}','rejected',$11,$10),
             ($3,$5,$7,'tok_1','st_review','approval','user',$8,'open','{}',NULL,$11,NULL),
             ($4,$5,$7,'tok_2','st_review','approval','user',$8,'expired','{}',NULL,$11,NULL)
    `, [newId('wft'), newId('wft'), newId('wft'), newId('wft'), tenantId, active, backlog, actor, offset(-45), ended, offset(-55)])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing tenant authorization')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions: createIdentitySessions(database, { masterKey }), resolvePermissions }) },
        routes: createWorkflowAnalyticsRoutes(kernel),
      })
      const get = (path: string) => app.fetch(new Request('https://forms.example.test/api/v1' + path, { headers: { cookie } }))
      const path = `/workflows/${workflowId}/analytics`
      expect((await get(path)).status).toBe(403)
      expect((await get(`/workflows/${foreignWorkflow}/analytics`)).status).toBe(404)
      await pool.query(`
        INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
        SELECT 'workflow-analytics-grant', tenant_id, workspace_id, 'role', $3, ARRAY['analytics:read']
        FROM core.forms WHERE tenant_id = $1 AND id = $2
      `, [tenantId, formId, roleId])
      const summary = await get(`/forms/${formId}/analytics/workflows`)
      expect(await summary.json()).toEqual({ items: [{ id: workflowId, name: 'Application review', version: 2 }] })
      const result = await get(path + '?days=7')
      expect(result.status, await result.clone().text()).toBe(200)
      expect(result.headers.get('cache-control')).toBe('no-store')
      expect(await result.json()).toMatchObject({
        version: 2, availableVersions: [2, 1],
        steps: [
          { id: 'st_review', name: 'Review application', completed: 2, measured: 1, averageMs: 600_000, medianMs: 600_000,
            approved: 1, rejected: 1, deadlines: 4, breaches: 3, waiting: 3, waitingUnderHour: 1, waitingUnderDay: 1, waitingDayOrMore: 1 },
          { id: 'st_notify', name: 'Send result', completed: 1, measured: 0, averageMs: null, medianMs: null, waiting: 0 },
        ],
      })
      expect(await (await get(path + '?version=1')).json()).toMatchObject({ version: 1, steps: [] })
      expect((await get(path + '?days=15')).status).toBe(422)
    } finally { await kernel.stop() }
  })
})
