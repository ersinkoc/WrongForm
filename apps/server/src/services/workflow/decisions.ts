import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { WrongformKernel } from '@wrongform/kernel'
import type { StepResult } from '@wrongform/workflow-engine'
import { workflowTaskDecisionSchema, workflowTaskIdSchema } from '@wrongform/workflow-engine'
import { jsonBodyRoute } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { requireFormPermission, withFormScope } from '../forms/form-access.js'
import { eligibleSubmissionMembers } from '../submissions/assignees.js'
import { acceptWorkflowInput } from './dispatch.js'
import { readWorkflowResponse } from './environment.js'
import type { InvokeWorkflowStep } from './runtime.js'
import { currentWorkflowRun, resultAlreadyQueued } from './runtime.js'
import { storedTaskRecord, taskSettings, workflowTaskRecord } from './tasks.js'

const taskColumns = 'id, run_id AS "runId", step_id AS "stepId", status, decision, comment, completed_by AS "completedBy", completed_at AS "completedAt"'
const openTask = storedTaskRecord.extend({
  tokenId: v.string(), assigneeType: v.enum(['user', 'role', 'email']), assigneeId: v.string(),
  spec: taskSettings, dueAt: v.date().nullable(),
})

function unavailable(): never {
  throw new WfError('workflow.task.not_found', 'The task was not found')
}

export function createWorkflowTaskDecisionRoute(kernel: Pick<WrongformKernel, 'requests' | 'events'>,
  invoke: (input: InvokeWorkflowStep) => Promise<StepResult | undefined>): HttpRoute {
  const withScope = withFormScope(kernel)
  return jsonBodyRoute({
    path: '/api/v1/tasks/{id}/complete', method: 'post', operationId: 'completeWorkflowTask', summary: 'Complete an open task assigned to the current member',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: workflowTaskIdSchema }],
    body: workflowTaskDecisionSchema, maxBodyBytes: 16_384, responses: { 204: { description: 'Task decision accepted' } },
  }, async ({ request, params }, input) => {
    const id = workflowTaskIdSchema.parse(params.id)
    await withScope(async (tx, scope) => {
      if (scope.actor.kind !== 'user') return unavailable()
      const { tenantId, actor, now } = scope
      const [reference] = await tx.query('SELECT run_id AS "runId" FROM core.workflow_tasks WHERE tenant_id = $1 AND id = $2', [tenantId, id])
      if (typeof reference?.runId !== 'string') return unavailable()
      const runScope = { tenantId, runId: reference.runId }
      const run = await currentWorkflowRun(tx, runScope)
      if (!run) return unavailable()
      const response = await readWorkflowResponse(tx, tenantId, run.submissionId)
      if (!response) return unavailable()
      requireFormPermission(scope, 'submissions:read', response.workspaceId)
      const [raw] = await tx.query(`
        SELECT ${taskColumns}, token_id AS "tokenId", assignee_type AS "assigneeType", assignee_id AS "assigneeId", spec, due_at AS "dueAt"
        FROM core.workflow_tasks WHERE tenant_id = $1 AND run_id = $2 AND id = $3 FOR UPDATE
      `, [tenantId, runScope.runId, id])
      if (!raw) return unavailable()
      const task = openTask.parse(raw)
      const roleId = task.assigneeType === 'role' ? task.assigneeId : undefined
      if (task.assigneeType === 'email' || (task.assigneeType === 'user' && task.assigneeId !== actor.id)) return unavailable()
      const [member] = await eligibleSubmissionMembers(tx, tenantId, response.workspaceId, {
        userIds: [actor.id], permissions: ['submissions:read'], limit: 1, ...(roleId && { roleId }),
      })
      if (!member) return unavailable()
      const token = run.state.tokens.find(candidate => candidate.id === task.tokenId && candidate.status === 'waiting' && !candidate.join)
      const resultKey = 'task:' + task.tokenId
      if (task.status !== 'open' || !token || (task.dueAt && task.dueAt <= now) || await resultAlreadyQueued(tx, runScope, resultKey) || await resultAlreadyQueued(tx, runScope, 'cancel')) {
        throw new WfError('conflict.workflow_task_closed', 'This task has already closed')
      }
      const [alreadyDecided] = await tx.query(`
        SELECT id FROM core.workflow_tasks
        WHERE tenant_id = $1 AND run_id = $2 AND token_id = $3 AND status = 'completed' AND completed_by = $4
      `, [tenantId, runScope.runId, token.id, actor.id])
      if (alreadyDecided) throw new WfError('conflict.workflow_task_decided', 'You have already decided this step')
      const step = run.definition.steps[token.stepId]
      if (!step || task.stepId !== step.id) return unavailable()
      const { decision, comment } = input
      const commentRule = task.spec.form?.requireComment
      const requiresComment = commentRule === 'always' || (commentRule === 'onReject' && decision === 'rejected')
      if (!task.spec.allowedDecisions.includes(decision) || (requiresComment && !comment)) {
        throw new WfError('validation.workflow_task_decision', 'Choose an allowed decision and provide the required comment')
      }
      request.signal.throwIfAborted()
      const occurredAt = now.toISOString()
      const [updated] = await tx.query(`
        UPDATE core.workflow_tasks SET status = 'completed', decision = $4, comment = $5, completed_by = $6, completed_at = $7
        WHERE tenant_id = $1 AND run_id = $2 AND id = $3 AND status = 'open' RETURNING ${taskColumns}
      `, [tenantId, runScope.runId, id, decision, comment || null, actor.id, occurredAt])
      if (!updated) throw new WfError('conflict.workflow_task_closed', 'This task has already closed')
      const all = await tx.query(`
        SELECT ${taskColumns} FROM core.workflow_tasks
        WHERE tenant_id = $1 AND run_id = $2 AND token_id = $3 ORDER BY created_at, id
      `, [tenantId, runScope.runId, token.id])
      const result = await invoke({ tx, response, token, step, state: run.state, signal: request.signal, work: {
        ...runScope, kind: 'task', occurredAt, task: workflowTaskRecord(updated), all: all.map(workflowTaskRecord),
      } })
      if (result) await acceptWorkflowInput(tx, runScope, resultKey, { occurredAt, input: { kind: 'stepResult', tokenId: token.id, result, actor } })
      request.signal.throwIfAborted()
      await tx.emit('workflow.task.completed', { runId: runScope.runId, stepId: step.id, decision }, { subject: { type: 'workflow_task', id } })
    })
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
  })
}
