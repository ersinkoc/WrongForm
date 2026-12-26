import { v } from '@oxog/vld'
import { submissionAssigneeIdSchema, submissionAssigneeSchema } from '@wrongform/builder-core/query'
import { can, WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { workflowTaskIdSchema } from '@wrongform/workflow-engine'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { requireFormPermission, requireFormWorkspace, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { eligibleSubmissionMembers, memberSearchSchema } from '../submissions/assignees.js'
import { readWorkflowResponse } from './environment.js'
import { currentWorkflowRun, resultAlreadyQueued } from './runtime.js'

const taskId = { in: 'path', name: 'id', required: true, schema: workflowTaskIdSchema } as const
const assignment = v.strictObject({
  tokenId: v.string(), stepId: v.string(), status: v.string(), kind: v.string(), dueAt: v.date().nullable(),
  hasPublicAction: v.boolean(),
  assigneeType: v.enum(['user', 'role', 'email']), assigneeId: v.string(),
  spec: v.object({ allowDelegate: v.boolean(), sla: v.object({ onTimeout: v.enum(['outcome', 'none']) }).exactOptional() }),
})
const eligible = { permissions: ['submissions:read'] as const, limit: 25 }
const directory = v.strictObject({ items: v.array(submissionAssigneeSchema) })

function unavailable(): never {
  throw new WfError('workflow.task.not_found', 'The task was not found')
}

async function taskToReassign(tx: OutboxTransaction, scope: FormScope, id: string, authority: SqlExecutor) {
  const { tenantId, actor, now } = scope
  const [reference] = await tx.query('SELECT run_id AS "runId" FROM core.workflow_tasks WHERE tenant_id = $1 AND id = $2', [tenantId, id])
  if (typeof reference?.runId !== 'string') return unavailable()
  const runScope = { tenantId, runId: reference.runId }
  const run = await currentWorkflowRun(tx, runScope)
  if (!run) return unavailable()
  const response = await readWorkflowResponse(tx, tenantId, run.submissionId, false, authority)
  if (!response) return unavailable()
  const { workspaceId } = response
  if (authority === tx) requireFormPermission(scope, 'submissions:read', workspaceId)
  else await requireFormWorkspace(authority, scope, 'submissions:read', workspaceId, true)
  const [value] = await tx.query(`
    SELECT token_id AS "tokenId", step_id AS "stepId", status, kind, assignee_type AS "assigneeType", assignee_id AS "assigneeId", due_at AS "dueAt", action_token_hash IS NOT NULL AS "hasPublicAction", spec
    FROM core.workflow_tasks WHERE tenant_id = $1 AND run_id = $2 AND id = $3 FOR UPDATE
  `, [tenantId, runScope.runId, id])
  if (!value) return unavailable()
  const task = assignment.parse(value)
  if (task.kind === 'review') return unavailable()
  const manager = can(scope.permissions, 'workflows:manage', { workspaceId })
  if (!manager) {
    if (!task.spec.allowDelegate || actor.kind !== 'user' || task.assigneeType === 'email') return unavailable()
    if (task.assigneeType === 'user' && task.assigneeId !== actor.id) return unavailable()
    const [holder] = await eligibleSubmissionMembers(authority, tenantId, workspaceId, {
      ...eligible, limit: 1, userIds: [actor.id], ...(task.assigneeType === 'role' && { roleId: task.assigneeId }),
    })
    if (!holder) return unavailable()
  }
  if (task.hasPublicAction) throw new WfError('conflict.workflow_task_public_action', 'This task has an active action link')
  const token = run.state.tokens.find(candidate => candidate.id === task.tokenId && candidate.status === 'waiting' && !candidate.join)
  if (task.status !== 'open' || !token || (task.dueAt && task.dueAt <= now && task.spec.sla?.onTimeout !== 'none')
      || await resultAlreadyQueued(tx, runScope, 'task:' + task.tokenId) || await resultAlreadyQueued(tx, runScope, 'cancel')) {
    throw new WfError('conflict.workflow_task_closed', 'This task has already closed')
  }
  return { ...runScope, workspaceId, ...task }
}

export function createWorkflowDelegationRoutes(kernel: Pick<WrongformKernel, 'requests' | 'events'>,
  content?: Pick<TenantContentRouter, 'write'>): readonly HttpRoute[] {
  const withScope = withFormScope(kernel, content)
  return [{
    path: '/api/v1/tasks/{id}/assignees', method: 'get', operationId: 'findWorkflowTaskAssignees', authentication: 'required',
    summary: 'Find available members for task reassignment',
    parameters: [taskId, { in: 'query', name: 'q', required: false, schema: memberSearchSchema }],
    responses: { 200: { description: 'Eligible member names', schema: directory } },
    async handler({ request, params }) {
      const id = workflowTaskIdSchema.parse(params.id)
      const search = memberSearchSchema.parse(new URL(request.url).searchParams.get('q') ?? '')
      const items = await withScope(async (tx, scope, authority) => {
        const { workspaceId } = await taskToReassign(tx, scope, id, authority)
        return eligibleSubmissionMembers(authority, scope.tenantId, workspaceId, { ...eligible, search })
      })
      return jsonResponse(directory.parse({ items }), 200, { 'Cache-Control': 'no-store' })
    },
  }, jsonBodyRoute({
    path: '/api/v1/tasks/{id}/reassign', method: 'post', operationId: 'reassignWorkflowTask', authentication: 'required',
    summary: 'Transfer an open workflow task to an eligible member', parameters: [taskId],
    body: v.strictObject({ userId: submissionAssigneeIdSchema }), maxBodyBytes: 512,
    responses: { 204: { description: 'Task reassigned' } },
  }, async ({ request, params }, { userId }) => {
    const id = workflowTaskIdSchema.parse(params.id)
    await withScope(async (tx, scope, authority) => {
      const { tenantId, runId, workspaceId, stepId, tokenId, assigneeType, assigneeId } = await taskToReassign(tx, scope, id, authority)
      if (assigneeType === 'user' && assigneeId === userId) return
      const [recipient] = await eligibleSubmissionMembers(authority, tenantId, workspaceId, { ...eligible, limit: 1, userIds: [userId] })
      if (!recipient) throw new WfError('validation.workflow_assignee', 'Choose an eligible member')
      const [duplicate] = await tx.query(`
        SELECT id FROM core.workflow_tasks WHERE tenant_id = $1 AND run_id = $2 AND token_id = $3
        AND ((status = 'completed' AND completed_by = $4) OR (status = 'open' AND assignee_type = 'user' AND assignee_id = $4))
      `, [tenantId, runId, tokenId, userId])
      if (duplicate) throw new WfError('conflict.workflow_task_assignee', 'This member already has a decision or task for the step')
      request.signal.throwIfAborted()
      await tx.query(`
        UPDATE core.workflow_tasks SET assignee_type = 'user', assignee_id = $4
        WHERE tenant_id = $1 AND run_id = $2 AND id = $3 AND status = 'open'
      `, [tenantId, runId, id, userId])
      await tx.emit('workflow.task.reassigned', { runId, stepId, userId }, { subject: { type: 'workflow_task', id } })
    })
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
  })]
}
