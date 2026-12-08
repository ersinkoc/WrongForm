import { createIdentitySessions, createWrongformKernel, emptySchema, EventProcessor, newId, runCoreMigrations } from '@wrongform/kernel'
import { assignWorkflowTask, createHttpApp, createSessionAuthenticator, createWorkflowDelegationRoutes, createWorkflowNotificationRoutes, createWorkflowRuntime, createWorkflowTaskDecisionRoute, registerWorkflowNotifications, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('transfers a task only to an eligible member and preserves its deadline', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 57)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const [member] = await pool.query('SELECT user_id AS id FROM core.memberships WHERE tenant_id = $1 AND role_id = $2', [tenantId, roleId])
    if (typeof member?.id !== 'string') expect.unreachable('Expected fixture member')
    const eligible = newId('usr')
    const restricted = newId('usr')
    await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'submissions:read') WHERE tenant_id = $1 AND id = $2",
      [tenantId, roleId])
    await pool.query("INSERT INTO core.users (id, name, email) VALUES ($1,'Eligible target','eligible@example.test'), ($2,'Other tenant','other@example.test')",
      [eligible, restricted])
    await pool.query("INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1,$2,$3,$4,'active')",
      [newId('mem'), tenantId, eligible, roleId])
    const versionId = newId('fv')
    const responseId = newId('sub')
    const workflowId = newId('wfl')
    const runId = newId('wfr')
    const taskId = newId('wft')
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'test')`, [versionId, tenantId, formId, emptySchema('en')])
    await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, "values", meta)
      VALUES ($1,$2,$3,$4,1,'{}','{}')`, [responseId, tenantId, formId, versionId])
    const definition = {
      version: 1, start: 'st_approval', trigger: { kind: 'manual' },
      steps: { st_approval: { id: 'st_approval', type: 'workflow-core-steps/approval', name: { en: 'Approval' }, config: {},
        transitions: [{ on: '*', to: '$end' }] } }, settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
    }
    await pool.query("INSERT INTO core.workflows (id, tenant_id, form_id, name, draft) VALUES ($1,$2,$3,'Fixture',$4::jsonb)",
      [workflowId, tenantId, formId, definition])
    await pool.query(`INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by)
      VALUES ($1,$2,1,$3::jsonb,'test')`, [tenantId, workflowId, definition])
    const enteredAt = new Date().toISOString()
    const dueAt = new Date(Date.parse(enteredAt) + 60_000)
    const waitingToken = { id: 'tok_1', stepId: 'st_approval', status: 'waiting' }
    const runState = { tokens: [{ ...waitingToken, enteredAt }], history: [], forks: [], vars: {}, entries: 1 }
    await pool.query(`INSERT INTO core.workflow_runs (id, tenant_id, workflow_id, workflow_version, submission_id, trigger_key, status, state)
      VALUES ($1,$2,$3,1,$4,'fixture','waiting',$5::jsonb)`, [runId, tenantId, workflowId, responseId, runState])
    await pool.query(`INSERT INTO core.workflow_tasks (id, tenant_id, run_id, token_id, step_id, kind, assignee_type, assignee_id, spec, due_at)
      VALUES ($1,$2,$3,'tok_1','st_approval','approval','user',$4,$5::jsonb,$6)`, [taskId, tenantId, runId, member.id,
      { title: { en: 'Approval' }, allowedDecisions: ['approved'], allowDelegate: true }, dueAt])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const authorization = kernel.authorization ?? expect.unreachable('Expected tenant authorization')
      const sessions = createIdentitySessions(database, { masterKey })
      const target = await sessions.issue(eligible, { mfaSatisfied: false })
      await sessions.switchTenant(target, tenantId)
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions: authorization.resolvePermissions }) },
        routes: [...createWorkflowNotificationRoutes(kernel), ...createWorkflowDelegationRoutes(kernel), createWorkflowTaskDecisionRoute(kernel,
          async () => ({ complete: { outcome: 'approved' } }))],
      })
      const holderHeaders = { cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json' }
      const targetHeaders = { cookie: sessionCookies(target).map(value => value.split(';', 1)[0]).join('; '),
        'X-WF-CSRF': target.csrfToken, 'Content-Type': 'application/json' }
      const task = `http://127.0.0.1/api/v1/tasks/${taskId}`
      const reassign = (headers: typeof holderHeaders, userId: string) => app.fetch(new Request(task + '/reassign',
        { method: 'POST', headers, body: JSON.stringify({ userId }) }))
      const decide = (headers: typeof holderHeaders) => app.fetch(new Request(task + '/complete',
        { method: 'POST', headers, body: '{"decision":"approved"}' }))
      expect((await reassign(targetHeaders, eligible)).status).toBe(404)
      expect((await reassign(holderHeaders, restricted)).status).toBe(422)
      const candidates = await app.fetch(new Request(task + '/assignees?q=eligible', { headers: holderHeaders }))
      expect(await candidates.json()).toEqual({ items: [{ id: eligible, name: 'Eligible target' }] })
      expect((await reassign(holderHeaders, eligible)).status).toBe(204)
      expect(await pool.query('SELECT assignee_id AS assignee, due_at AS due FROM core.workflow_tasks WHERE tenant_id = $1 AND id = $2', [tenantId, taskId]))
        .toEqual([{ assignee: eligible, due: dueAt }])
      expect((await decide(holderHeaders)).status).toBe(404)
      expect((await decide(targetHeaders)).status).toBe(204)
      expect(await pool.query("SELECT payload -> 'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'workflow.task.reassigned'", [tenantId]))
        .toEqual([{ data: { runId, stepId: 'st_approval', userId: eligible } }])

      const outbox = kernel.events.outbox ?? expect.unreachable('Expected escalation outbox')
      registerWorkflowNotifications(kernel.events.consumers)
      const processor = new EventProcessor(outbox, kernel.events.consumers)
      await pool.query("UPDATE core.workflows SET status = 'published', current_version = 1 WHERE tenant_id = $1 AND id = $2", [tenantId, workflowId])
      const started = '2099-01-02T15:00:00.000Z'
      const escalates = '2099-01-05T13:00:00.000Z'
      const deadline = '2099-01-05T15:00:00.000Z'
      const [form] = await pool.query('SELECT workspace_id AS id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
      if (typeof form?.id !== 'string') expect.unreachable('Expected fixture workspace')
      const runtime = createWorkflowRuntime({ outbox, registries: kernel.registries, assign: assignWorkflowTask,
        now: () => new Date(escalates), async invoke() { return expect.unreachable('Escalation does not invoke a plugin step') } })
      const signal = new AbortController().signal
      for (const [mode, originalStatus] of [['add', 'open'], ['reassign', 'escalated']] as const) {
        const runId = newId('wfr')
        const taskId = newId('wft')
        await pool.query(`INSERT INTO core.workflow_runs (id, tenant_id, workflow_id, workflow_version, submission_id, trigger_key, status, state)
          VALUES ($1,$2,$3,1,$4,$5,'waiting',$6::jsonb)`, [runId, tenantId, workflowId, responseId, mode,
          { ...runState, tokens: [{ ...waitingToken, enteredAt: started }] }])
        const scope = { tenantId, runId, workflowId, workspaceId: form.id, submissionId: responseId }
        const assignee = { kind: 'user', userId: member.id } as const
        const spec = { kind: 'approval' as const, title: { en: 'Approval' }, allowedDecisions: ['approved'], allowDelegate: true, assignee,
          sla: { dueIn: 'PT8H', onTimeout: 'none' as const, businessHours: { timezone: 'UTC', days: [1, 2, 3, 4, 5], from: '09:00', to: '17:00' },
            escalate: { after: 'PT6H', to: { kind: 'user' as const, userId: eligible }, mode } } }
        const assignment = await outbox.transaction({ tenantId, actor: { kind: 'system' }, now: new Date(started), requestId: newId('req') },
          tx => assignWorkflowTask(tx, scope, spec, 'st_approval', () => null, started))
        expect(assignment).toEqual([{ type: 'user', id: member.id, stepId: 'st_approval', dueAt: deadline, escalationAt: escalates }])
        await pool.query(`INSERT INTO core.workflow_tasks (id, tenant_id, run_id, token_id, step_id, kind, assignee_type, assignee_id, spec, due_at)
          VALUES ($1,$2,$3,'tok_1','st_approval','approval','user',$4,$5::jsonb,$6)`, [taskId, tenantId, runId, member.id, spec, deadline])
        const job = { kind: 'timer' as const, eventId: newId('evt'), tenantId, runId, tokenId: 'tok_1',
          name: 'core.workflow.task_escalation:' + taskId, at: escalates, occurredAt: started }
        await runtime(job, signal)
        await runtime(job, signal)
        expect(await pool.query(`SELECT assignee_id AS assignee, status, due_at AS due
          FROM core.workflow_tasks WHERE tenant_id = $1 AND run_id = $2 ORDER BY created_at, id`, [tenantId, runId]))
          .toEqual([{ assignee: member.id, status: originalStatus, due: new Date(deadline) }, { assignee: eligible, status: 'open', due: new Date(deadline) }])
        expect(await pool.query("SELECT payload -> 'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'workflow.task.escalated' AND payload #>> '{subject,id}' = $2",
          [tenantId, taskId])).toEqual([{ data: { runId, stepId: 'st_approval', decision: mode } }])
        const [created] = await pool.query(`
          SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'workflow.task.created' AND payload #>> '{data,runId}' = $2
        `, [tenantId, runId])
        expect(await processor.consume('core.notify-task-assigned', created?.payload)).toBe('consumed')
        expect(await processor.consume('core.notify-task-assigned', created?.payload)).toBe('duplicate')
      }
      const listNotices = (headers: typeof targetHeaders) => app.fetch(new Request('http://127.0.0.1/api/v1/notifications', { headers }))
      const notices = await listNotices(targetHeaders)
      expect(notices.status).toBe(200)
      expect(await notices.json()).toMatchObject({
        unread: 2, items: Array.from({ length: 2 }, () => ({
          kind: 'task_escalated', target: { taskId: expect.any(String), submissionId: responseId, formId },
        })),
      })
      expect(await (await listNotices(holderHeaders)).json()).toEqual({ items: [], unread: 0 })
    } finally { await kernel.stop() }
  })
})
