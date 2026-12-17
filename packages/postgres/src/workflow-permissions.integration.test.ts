import { v } from '@oxog/vld'
import { createIdentitySessions, emptySchema, newId, runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import {
  createHttpApp, createResponseWorkflowRoutes, createSessionAuthenticator, createWorkflowBatchApprovalRoute,
  createWorkflowDelegationRoutes, createWorkflowStepInvocation, createWorkflowTaskDecisionRoute, createWorkflowTaskListRoute, sessionCookies,
} from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'
import { withWorkflowKernel } from './workflow-kernel-test-fixture.js'

const publicUrl = 'https://wrongform.test'
const roles = ['owner', 'admin', 'editor', 'reviewer', 'viewer'] as const
const identity = v.object({ id: v.string() })
const page = v.object({ items: v.array(identity) })
const stepId = 'st_approval'
const tokenId = 'tok_1'
const initialState = { tokens: [], forks: [], vars: {}, entries: 1, history: [] }
const approve = { decision: 'approved' }
const unused = (): never => expect.unreachable('The approval fixture requested an unrelated capability')

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('separates workflow management from assigned task decisions for each default role', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('workflow-fixture','Workflow fixture','{}')")
    const database = identityDatabase(pool, ['plugins'])

    async function seedOrganization(slug: string) {
      const tenantId = newId('tnt')
      await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,'workflow-fixture','active')", [tenantId, slug])
      const users = []
      for (const key of roles) {
        const id = newId('usr')
        const roleId = newId('rol')
        await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [id, key, `${key}@${slug}.example.test`])
        await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
          [roleId, tenantId, key, systemRolePermissions[key]])
        await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
          [newId('mem'), tenantId, id, roleId])
        users.push({ id, key })
      }
      const owner = users.find(user => user.key === 'owner') ?? expect.unreachable('Expected the owner')
      const workspaceId = newId('ws')
      const formId = newId('frm')
      const formVersionId = newId('fv')
      const submissionId = newId('sub')
      const workflowId = newId('wfl')
      const schema = emptySchema('en')
      await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Workflow workspace')", [workspaceId, tenantId])
      await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,title,slug,status,draft_schema,created_by)
        VALUES ($1,$2,$3,'Workflow form','workflow','draft',$4::jsonb,$5)`, [formId, tenantId, workspaceId, schema, owner.id])
      await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
        VALUES ($1,$2,$3,1,$4::jsonb,'current','{}',0,$5)`, [formVersionId, tenantId, formId, schema, owner.id])
      await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2",
        [tenantId, formId, formVersionId])
      await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta)
        VALUES ($1,$2,$3,$4,1,'{}','{}')`, [submissionId, tenantId, formId, formVersionId])
      const definition = { version: 1, start: stepId, trigger: { kind: 'manual' },
        steps: { [stepId]: { id: stepId, type: 'workflow-core-steps/approval', name: { en: 'Review' },
          config: { mode: 'any', assignees: [{ kind: 'user', userId: owner.id }], allowDelegate: true, allowBulk: true, requireComment: 'never' },
          transitions: [{ on: '*', to: '$end' }] } }, settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } } }
      await pool.query("INSERT INTO core.workflows (id,tenant_id,form_id,name,draft) VALUES ($1,$2,$3,'Response review',$4::jsonb)",
        [workflowId, tenantId, formId, definition])
      await pool.query(`INSERT INTO core.workflow_versions (tenant_id,workflow_id,version,definition,published_by)
        VALUES ($1,$2,1,$3::jsonb,$4)`, [tenantId, workflowId, definition, owner.id])
      await pool.query("UPDATE core.workflows SET status = 'published', current_version = 1 WHERE tenant_id = $1 AND id = $2",
        [tenantId, workflowId])

      async function seedRun(status: 'waiting' | 'failed', trigger: string, state: object) {
        const id = newId('wfr')
        await pool.query(`INSERT INTO core.workflow_runs (id,tenant_id,workflow_id,workflow_version,submission_id,trigger_key,status,state)
          VALUES ($1,$2,$3,1,$4,$5,$6,$7::text::jsonb)`, [id, tenantId, workflowId, submissionId, trigger, status, JSON.stringify(state)])
        return id
      }
      async function seedTask(userId: string, label: string) {
        const enteredAt = '2026-01-01T00:00:00.000Z'
        const runId = await seedRun('waiting', label, { ...initialState, tokens: [{ id: tokenId, stepId, status: 'waiting', enteredAt }] })
        const id = newId('wft')
        const spec = { kind: 'approval', assignee: { kind: 'user', userId }, title: { en: 'Review' },
          allowedDecisions: ['approved', 'rejected'], allowDelegate: true, allowBulk: true, form: { requireComment: 'never' } }
        await pool.query(`INSERT INTO core.workflow_tasks (id,tenant_id,run_id,token_id,step_id,kind,assignee_type,assignee_id,spec)
          VALUES ($1,$2,$3,$4,$5,'approval','user',$6,$7::jsonb)`, [id, tenantId, runId, tokenId, stepId, userId, spec])
        return { id, runId }
      }

      const fixtures = await Promise.all(users.map(async user => ({
        ...user,
        direct: await seedTask(user.id, user.key + '-direct'),
        batch: await seedTask(user.id, user.key + '-batch'),
        failed: await seedRun('failed', user.key + '-failed', {
          ...initialState, failure: { code: 'workflow.step_failed', stepId, retryable: true },
        }),
      })))
      return { tenantId, workflowId, submissionId, users: fixtures, owner, sentinel: await seedTask(owner.id, 'delegation-fixture') }
    }

    const north = await seedOrganization('north-workflow')
    const south = await seedOrganization('south-workflow')
    await withWorkflowKernel(database, pool, [north.tenantId, south.tenantId], async kernel => {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected the PostgreSQL authorizer')
      const sessions = createIdentitySessions(database, { masterKey: Buffer.alloc(32, 183) })
      const invoke = createWorkflowStepInvocation(kernel, () => ({
        resolveAssignees: unused,
        actions: { notify: unused, classify: unused, generateDocument: unused, postWebhook: unused },
        services: { notify: { send: unused }, net: { fetch: unused }, documents: { generate: unused }, ai: { chat: unused },
          secrets: { get: unused }, submissions: { get: unused, list: unused, update: unused, addNote: unused } },
      }))
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [
          ...createResponseWorkflowRoutes(kernel), ...createWorkflowDelegationRoutes(kernel), createWorkflowTaskListRoute(kernel),
          createWorkflowTaskDecisionRoute(kernel, invoke), createWorkflowBatchApprovalRoute(kernel, invoke),
        ],
      })
      async function signIn(userId: string, tenantId: string, revoke = false) {
        const session = await sessions.issue(userId, { mfaSatisfied: false })
        await sessions.switchTenant(session, tenantId)
        if (revoke) expect(await sessions.revoke(session.token)).toBe(true)
        const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
        return async (path: string, status: number, method = 'GET', body?: object, headers?: Record<string, string>) => {
          const response = await app.fetch(new Request(publicUrl + '/api/v1' + path, { method,
            headers: { cookie, 'X-WF-CSRF': session.csrfToken, 'X-WF-Tenant': tenantId,
              ...(body && { 'Content-Type': 'application/json' }), ...headers },
            ...(body && { body: JSON.stringify(body) }),
          }))
          expect(response.status, method + ' ' + path).toBe(status)
          return response
        }
      }

      for (const [current, other] of [[north, south], [south, north]] as const) {
        const runs = '/submissions/' + current.submissionId + '/workflow-runs'
        const foreignRuns = '/submissions/' + other.submissionId + '/workflow-runs'
        const currentRun = '/workflow-runs/' + current.sentinel.runId
        const foreignRun = '/workflow-runs/' + other.sentinel.runId
        const currentTask = '/tasks/' + current.sentinel.id
        const foreignTask = '/tasks/' + other.sentinel.id
        const ownerRequest = await signIn(current.owner.id, current.tenantId)
        for (const user of current.users) {
          const manager = user.key === 'owner' || user.key === 'admin' || user.key === 'editor'
          const request = user.key === 'owner' ? ownerRequest : await signIn(user.id, current.tenantId)
          const status = manager ? 200 : 403
          const ownTask = '/tasks/' + user.direct.id
          const failed = '/workflow-runs/' + user.failed + '/retry'
          const list = await request(runs, status)
          const timeline = await request(currentRun, status)
          await request(foreignRuns, 404)
          await request(foreignRuns, 404, 'POST', { workflowId: other.workflowId })
          await request(foreignRun, 404)
          await request(foreignRun + '/retry', 404, 'POST', {})
          await request(foreignRun + '/cancel', 404, 'POST', {})
          const started = await request(runs, manager ? 202 : 403, 'POST', { workflowId: current.workflowId })
          const retry = await request(failed, manager ? 202 : 403, 'POST', {})
          if (manager) {
            expect(await list.json()).toMatchObject({ available: [{ id: current.workflowId }] })
            expect(await timeline.json()).toMatchObject({ active: [{ stepId, status: 'waiting' }] })
            expect(await retry.json()).toEqual({ id: user.failed })
            const { id } = identity.parse(await started.json())
            await request('/workflow-runs/' + id + '/cancel', 202, 'POST', {})
            expect(await pool.query("SELECT input_key FROM core.workflow_run_inputs WHERE tenant_id = $1 AND run_id = $2 AND input_key = 'cancel'",
              [current.tenantId, id])).toEqual([{ input_key: 'cancel' }])
            if (user.key !== 'owner') {
              await request(currentTask + '/assignees', 200)
              await request(currentTask + '/reassign', 204, 'POST', { userId: user.id })
              await ownerRequest(currentTask + '/reassign', 204, 'POST', { userId: current.owner.id })
            }
          } else {
            await request(currentRun + '/cancel', 403, 'POST', {})
            await request(currentTask + '/assignees', 404)
            await request(currentTask + '/reassign', 404, 'POST', { userId: user.id })
          }

          const tasks = await request('/tasks', 200)
          const taskIds = page.parse(await tasks.json()).items.map(task => task.id).sort()
          expect(taskIds).toEqual([user.direct.id, user.batch.id, ...(user.key === 'owner' ? [current.sentinel.id] : [])].sort())
          expect(await (await request('/tasks?submissionId=' + other.submissionId, 200)).json()).toMatchObject({ items: [] })
          await request(foreignTask + '/assignees', 404)
          await request(foreignTask + '/reassign', 404, 'POST', { userId: user.id })
          await request(foreignTask + '/complete', 404, 'POST', approve)
          await request('/tasks/approve-batch', 404, 'POST', { taskIds: [user.batch.id, other.sentinel.id] })
          const unassigned = user.key === 'owner'
            ? current.users.find(candidate => candidate.key === 'admin')?.direct.id ?? expect.unreachable('Expected the admin task')
            : current.sentinel.id
          await request('/tasks/' + unassigned + '/complete', 404, 'POST', approve)
          await request('/tasks/approve-batch', 404, 'POST', { taskIds: [user.batch.id, unassigned] })
          expect(await pool.query('SELECT status FROM core.workflow_tasks WHERE tenant_id = $1 AND id = $2', [current.tenantId, user.batch.id]))
            .toEqual([{ status: 'open' }])

          const assignable = await request(ownTask + '/assignees', 200)
          expect(page.parse(await assignable.json()).items.map(member => member.id).sort()).toEqual(current.users.map(member => member.id).sort())
          await request(ownTask + '/reassign', 422, 'POST', { userId: other.owner.id })
          if (user.key !== 'owner') {
            await request(ownTask + '/reassign', 204, 'POST', { userId: current.owner.id })
            await request(ownTask + '/complete', 404, 'POST', approve)
            await ownerRequest(ownTask + '/reassign', 204, 'POST', { userId: user.id })
          }
          if (user.key === 'owner') {
            const revoked = await signIn(user.id, current.tenantId, true)
            await revoked(ownTask + '/complete', 401, 'POST', approve)
            await request(ownTask + '/complete', 403, 'POST', approve, { 'X-WF-CSRF': 'invalid' })
            await request(ownTask + '/complete', 409, 'POST', approve, { 'X-WF-Tenant': other.tenantId })
          }
          await request(ownTask + '/complete', 204, 'POST', approve)
          await request('/tasks/approve-batch', 204, 'POST', { taskIds: [user.batch.id] })
          expect(await pool.query(`SELECT status, decision, completed_by FROM core.workflow_tasks
            WHERE tenant_id = $1 AND id = ANY($2::text[])`, [current.tenantId, [user.direct.id, user.batch.id]]))
            .toEqual(Array.from({ length: 2 }, () => ({ status: 'completed', decision: 'approved', completed_by: user.id })))
          expect(await pool.query(`SELECT count(*)::int AS count FROM core.workflow_run_inputs
            WHERE tenant_id = $1 AND run_id = ANY($2::text[]) AND input_key = 'task:' || $3`,
          [current.tenantId, [user.direct.runId, user.batch.runId], tokenId])).toEqual([{ count: 2 }])
        }
      }
    })
  })
}, 35_000)
