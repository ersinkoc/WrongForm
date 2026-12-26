import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { DatabasePools, OutboxTransaction, SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import type { StepResult, WorkflowTaskDecision } from '@wrongform/workflow-engine'
import { workflowBatchApprovalSchema, workflowTaskDecisionSchema, workflowTaskIdSchema } from '@wrongform/workflow-engine'
import { maxRespondentSubmissionBytes } from '../../api/schemas/respondent.js'
import { jsonBodyRoute } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { requireFormPermission, requireFormWorkspace, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { ifMatch } from '../tenancy/record-revision.js'
import { eligibleSubmissionMembers } from '../submissions/assignees.js'
import type { createProtectedResponseValues } from '../submissions/protected-values.js'
import { acceptWorkflowInput } from './dispatch.js'
import { readWorkflowResponse } from './environment.js'
import type { InvokeWorkflowStep } from './runtime.js'
import { currentWorkflowRun, resultAlreadyQueued } from './runtime.js'
import { createWorkflowResponseEdits } from './task-response-edit.js'
import { canApproveInBatch, storedTaskRecord, taskSettings, workflowTaskRecord } from './tasks.js'

const taskColumns = 'id, run_id AS "runId", step_id AS "stepId", status, decision, comment, completed_by AS "completedBy", completed_at AS "completedAt"'
const openTask = storedTaskRecord.extend({
  tokenId: v.string(), kind: v.string(), assigneeType: v.enum(['user', 'role', 'email']), assigneeId: v.string(),
  spec: taskSettings, dueAt: v.date().nullable(),
})

function unavailable(): never {
  throw new WfError('workflow.task.not_found', 'The task was not found')
}

function checkDecision(task: v.infer<typeof openTask>, decision: string, comment: string | undefined) {
  const commentRule = task.spec.form?.requireComment
  const requiresComment = commentRule === 'always' || (commentRule === 'onReject' && decision === 'rejected')
  if (!task.spec.allowedDecisions.includes(decision) || (requiresComment && !comment)) {
    throw new WfError('validation.workflow_task_decision', 'Choose an allowed decision and provide the required comment')
  }
}

async function loadDecision(tx: OutboxTransaction, scope: FormScope, id: string, lockTask: boolean, authority: SqlExecutor) {
  if (scope.actor.kind !== 'user') return unavailable()
  const { tenantId, actor, now } = scope
  const [reference] = await tx.query('SELECT run_id AS "runId" FROM core.workflow_tasks WHERE tenant_id = $1 AND id = $2', [tenantId, id])
  if (typeof reference?.runId !== 'string') return unavailable()
  const runScope = { tenantId, runId: reference.runId }
  const run = await currentWorkflowRun(tx, runScope)
  if (!run) return unavailable()
  const response = await readWorkflowResponse(tx, tenantId, run.submissionId, false, authority)
  if (!response) return unavailable()
  if (authority === tx) requireFormPermission(scope, 'submissions:read', response.workspaceId)
  else await requireFormWorkspace(authority, scope, 'submissions:read', response.workspaceId, lockTask)
  const [raw] = await tx.query(`
    SELECT ${taskColumns}, token_id AS "tokenId", kind, assignee_type AS "assigneeType", assignee_id AS "assigneeId", spec, due_at AS "dueAt"
    FROM core.workflow_tasks WHERE tenant_id = $1 AND run_id = $2 AND id = $3 ${lockTask ? 'FOR UPDATE' : ''}
  `, [tenantId, runScope.runId, id])
  if (!raw) return unavailable()
  const task = openTask.parse(raw)
  const roleId = task.assigneeType === 'role' ? task.assigneeId : undefined
  if (task.kind === 'review' || task.assigneeType === 'email' || (task.assigneeType === 'user' && task.assigneeId !== actor.id)) return unavailable()
  const [member] = await eligibleSubmissionMembers(authority, tenantId, response.workspaceId, {
    userIds: [actor.id], permissions: ['submissions:read'], limit: 1, ...(roleId && { roleId }),
  })
  if (!member) return unavailable()
  const token = run.state.tokens.find(candidate => candidate.id === task.tokenId && candidate.status === 'waiting' && !candidate.join)
  const resultKey = 'task:' + task.tokenId
  if (task.status !== 'open' || !token || (task.dueAt && task.dueAt <= now && task.spec.sla?.onTimeout !== 'none') || await resultAlreadyQueued(tx, runScope, resultKey) || await resultAlreadyQueued(tx, runScope, 'cancel')) {
    throw new WfError('conflict.workflow_task_closed', 'This task has already closed')
  }
  const [alreadyDecided] = await tx.query(`
    SELECT id FROM core.workflow_tasks
    WHERE tenant_id = $1 AND run_id = $2 AND token_id = $3 AND status = 'completed' AND completed_by = $4
  `, [tenantId, runScope.runId, token.id, actor.id])
  if (alreadyDecided) throw new WfError('conflict.workflow_task_decided', 'You have already decided this step')
  const step = run.definition.steps[token.stepId]
  if (!step || task.stepId !== step.id) return unavailable()
  return { actor, now, runScope, run, response, task, token, resultKey, step }
}

type LoadedDecision = Awaited<ReturnType<typeof loadDecision>>
type Invoke = (input: InvokeWorkflowStep) => Promise<StepResult | undefined>

async function saveDecision(tx: OutboxTransaction, { actor, now, runScope, run, task, token, resultKey, step }: LoadedDecision,
  response: LoadedDecision['response'], decision: string, comment: string | undefined, invoke: Invoke, signal: AbortSignal, authority: SqlExecutor) {
  signal.throwIfAborted()
  const { tenantId, runId } = runScope
  const occurredAt = now.toISOString()
  const [updated] = await tx.query(`
    UPDATE core.workflow_tasks SET status = 'completed', decision = $4, comment = $5, completed_by = $6, completed_at = $7
    WHERE tenant_id = $1 AND run_id = $2 AND id = $3 AND status = 'open' RETURNING ${taskColumns}
  `, [tenantId, runId, task.id, decision, comment || null, actor.id, occurredAt])
  if (!updated) throw new WfError('conflict.workflow_task_closed', 'This task has already closed')
  const all = await tx.query(`
    SELECT ${taskColumns} FROM core.workflow_tasks
    WHERE tenant_id = $1 AND run_id = $2 AND token_id = $3 ORDER BY created_at, id
  `, [tenantId, runId, token.id])
  const result = await invoke({ tx, ...(authority !== tx && { authority }), response, token, step, state: run.state, signal, work: {
    ...runScope, kind: 'task', occurredAt, task: workflowTaskRecord(updated), all: all.map(workflowTaskRecord),
  } })
  if (result) await acceptWorkflowInput(tx, runScope, resultKey, { occurredAt, input: { kind: 'stepResult', tokenId: token.id, result, actor } })
  signal.throwIfAborted()
  await tx.emit('workflow.task.completed', { runId, stepId: step.id, decision }, { subject: { type: 'workflow_task', id: task.id } })
}

export async function completeWorkflowMemberTask(tx: OutboxTransaction, scope: FormScope, authority: SqlExecutor, id: string,
  { decision, comment }: Omit<WorkflowTaskDecision, 'values'>, invoke: Invoke, signal: AbortSignal) {
  const loaded = await loadDecision(tx, scope, id, true, authority)
  checkDecision(loaded.task, decision, comment)
  await saveDecision(tx, loaded, loaded.response, decision, comment, invoke, signal, authority)
}

export function createWorkflowTaskDecisionRoute(kernel: Pick<WrongformKernel, 'requests' | 'events' | 'registries' | 'hooks' | 'isCurrentPlugin'>,
  invoke: Invoke, database?: Pick<DatabasePools, 'withTenant'>, protection?: ReturnType<typeof createProtectedResponseValues>,
  content?: Pick<TenantContentRouter, 'read' | 'write'>): HttpRoute {
  const withScope = withFormScope(kernel, content)
  const edits = createWorkflowResponseEdits(kernel, database, protection, content)
  return jsonBodyRoute({
    path: '/api/v1/tasks/{id}/complete', method: 'post', operationId: 'completeWorkflowTask', summary: 'Complete an open task assigned to the current member',
    authentication: 'required', parameters: [
      { in: 'path', name: 'id', required: true, schema: workflowTaskIdSchema }, { ...ifMatch, required: false },
    ],
    body: workflowTaskDecisionSchema, maxBodyBytes: maxRespondentSubmissionBytes, responses: { 204: { description: 'Task decision accepted' } },
  }, async ({ request, params }, input) => {
    const id = workflowTaskIdSchema.parse(params.id)
    const { decision, comment, values } = input
    const prepared = values && Object.keys(values).length ? await withScope(async (tx, scope, authority) => {
      const { response, task } = await loadDecision(tx, scope, id, false, authority)
      checkDecision(task, decision, comment)
      return edits.prepare(tx, scope, response, task.spec.form?.editableKeys ?? [], Object.keys(values), request, authority)
    }) : undefined
    const edit = prepared && values ? await edits.validate(prepared, values, request.signal) : undefined
    await withScope(async (tx, scope, authority) => {
      if (!prepared) return completeWorkflowMemberTask(tx, scope, authority, id, input, invoke, request.signal)
      const loaded = await loadDecision(tx, scope, id, true, authority)
      const { response, task } = loaded
      checkDecision(task, decision, comment)
      const responseForStep = await edits.apply(tx, scope, response, prepared, edit, request, authority)
      await saveDecision(tx, loaded, responseForStep, decision, comment, invoke, request.signal, authority)
    })
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
  })
}


export function createWorkflowBatchApprovalRoute(kernel: Pick<WrongformKernel, 'requests' | 'events'>, invoke: Invoke,
  content?: Pick<TenantContentRouter, 'write'>): HttpRoute {
  const withScope = withFormScope(kernel, content)
  return jsonBodyRoute({
    path: '/api/v1/tasks/approve-batch', method: 'post', operationId: 'approveWorkflowTasks', summary: 'Approve selected open member tasks',
    authentication: 'required', body: workflowBatchApprovalSchema, maxBodyBytes: 16_384,
    responses: { 204: { description: 'Every selected task was approved' } },
  }, async ({ request }, { taskIds }) => {
    await withScope(async (tx, scope, authority) => {
      if (scope.actor.kind !== 'user') return unavailable()
      const ordered = await tx.query(`
        SELECT id FROM core.workflow_tasks WHERE tenant_id = $1 AND id = ANY($2::text[]) ORDER BY run_id, id
      `, [scope.tenantId, taskIds])
      if (ordered.length !== taskIds.length) return unavailable()
      for (const row of ordered) {
        const id = workflowTaskIdSchema.parse(row.id)
        const loaded = await loadDecision(tx, scope, id, true, authority)
        const { response, task } = loaded
        if (!canApproveInBatch(task.kind, task.spec)) {
          throw new WfError('validation.workflow_task_batch', 'One of the selected tasks does not allow bulk approval')
        }
        checkDecision(task, 'approved', undefined)
        await saveDecision(tx, loaded, response, 'approved', undefined, invoke, request.signal, authority)
      }
    })
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
  })
}
