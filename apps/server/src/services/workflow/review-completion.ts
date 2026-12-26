import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor } from '@wrongform/kernel'
import type { StepResult } from '@wrongform/workflow-engine'
import { acceptWorkflowInput } from './dispatch.js'
import { readWorkflowResponse } from './environment.js'
import { currentWorkflowRun, resultAlreadyQueued } from './runtime.js'
import type { InvokeWorkflowStep } from './runtime.js'
import { workflowTaskRecord } from './tasks.js'

const reviewSource = v.strictObject({ runId: v.string(), taskId: v.string(), tokenId: v.string(), stepId: v.string() })

function unavailable(): never {
  throw new WfError('auth.unauthenticated', 'The response editing link is not available')
}

export async function lockWorkflowReview(tx: OutboxTransaction, tenantId: string, submissionId: string, correctionId: string) {
  const [row] = await tx.query(`
    SELECT t.run_id AS "runId", t.id AS "taskId", t.token_id AS "tokenId", t.step_id AS "stepId"
    FROM core.submission_correction_requests c JOIN core.workflow_tasks t
      ON t.tenant_id = c.tenant_id AND t.id = c.workflow_task_id
    WHERE c.tenant_id = $1 AND c.submission_id = $2 AND c.id = $3
  `, [tenantId, submissionId, correctionId])
  if (!row) return
  const { runId, taskId, tokenId, stepId } = reviewSource.parse(row)
  const runScope = { tenantId, runId }
  const run = await currentWorkflowRun(tx, runScope)
  const token = run?.state.tokens.find(candidate => candidate.id === tokenId && candidate.stepId === stepId && candidate.status === 'waiting' && !candidate.join)
  const step = run?.definition.steps[stepId]
  if (!run || run.submissionId !== submissionId || !token || step?.type !== 'workflow-core-steps/review'
    || await resultAlreadyQueued(tx, runScope, 'cancel') || await resultAlreadyQueued(tx, runScope, 'task:' + tokenId)) return unavailable()
  return { runScope, taskId, token, step, state: run.state }
}

type LockedReview = NonNullable<Awaited<ReturnType<typeof lockWorkflowReview>>>

export async function completeWorkflowReview(tx: OutboxTransaction, review: LockedReview, submissionId: string, actorId: string, now: Date,
  signal: AbortSignal, invoke: (input: InvokeWorkflowStep) => Promise<StepResult | undefined>, authority: SqlExecutor = tx): Promise<void> {
  const { runScope, taskId, token, step, state } = review
  const response = await readWorkflowResponse(tx, runScope.tenantId, submissionId, false, authority)
  if (!response) return unavailable()
  const [updated] = await tx.query(`
    UPDATE core.workflow_tasks SET status = 'completed', decision = 'resubmitted', completed_by = $4, completed_at = $5
    WHERE tenant_id = $1 AND run_id = $2 AND id = $3 AND kind = 'review' AND status = 'open'
      AND (due_at IS NULL OR due_at > statement_timestamp() OR spec->'sla'->>'onTimeout' = 'none')
    RETURNING id, run_id AS "runId", step_id AS "stepId", status, decision, comment, completed_by AS "completedBy", completed_at AS "completedAt"
  `, [runScope.tenantId, runScope.runId, taskId, actorId, now])
  if (!updated) return unavailable()
  const task = workflowTaskRecord(updated)
  const occurredAt = now.toISOString()
  const result = await invoke({ tx, ...(authority !== tx && { authority }), response, token, step, state, signal, work: { ...runScope, kind: 'task', occurredAt, task, all: [task] } })
  if (!result) return unavailable()
  const accepted = await acceptWorkflowInput(tx, runScope, 'task:' + token.id, {
    occurredAt, input: { kind: 'stepResult', tokenId: token.id, result, actor: { kind: 'respondent', id: actorId } },
  })
  if (!accepted) return unavailable()
  await tx.emit('workflow.task.completed', { runId: runScope.runId, stepId: step.id, decision: 'resubmitted' },
    { subject: { type: 'workflow_task', id: taskId } })
}
