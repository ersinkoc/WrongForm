import { v } from '@oxog/vld'
import { newId } from '@wrongform/kernel'
import type { Outbox, OutboxTransaction, WrongformKernel } from '@wrongform/kernel'
import { workflowDefinitionSchema, workflowRunStateSchema } from '@wrongform/workflow-engine'
import type { RunState, RunToken, StepResult, WorkflowStep } from '@wrongform/workflow-engine'
import { advanceWorkflowRun } from './advance-job.js'
import type { RunScope } from './advance-job.js'
import { acceptWorkflowInput } from './dispatch.js'
import type { WorkflowWork } from './dispatch.js'
import { persistWorkflowEffects } from './effects.js'
import type { Assign } from './effects.js'
import { readWorkflowResponse, workflowEnvironment, workflowFunctions } from './environment.js'
import type { WorkflowResponse } from './environment.js'
import { recordWorkflowAttempt, retryWorkflowWork, workflowAttemptKey } from './failures.js'

const selectedRun = v.strictObject({ submissionId: v.string(), definition: workflowDefinitionSchema, state: workflowRunStateSchema })

export interface InvokeWorkflowStep {
  readonly tx: OutboxTransaction
  readonly work: Extract<WorkflowWork, { kind: 'step' | 'timer' }>
  readonly state: RunState
  readonly step: WorkflowStep
  readonly token: RunToken
  readonly response: WorkflowResponse
  readonly signal: AbortSignal
}

interface Operations {
  readonly outbox: Pick<Outbox, 'transaction'>
  readonly registries: WrongformKernel['registries']
  readonly assign: Assign
  readonly now?: () => Date
  invoke(context: InvokeWorkflowStep): Promise<StepResult | undefined>
}

async function currentRun(tx: OutboxTransaction, scope: RunScope) {
  const [record] = await tx.query(`
    SELECT r.submission_id AS "submissionId", r.state, v.definition
    FROM core.workflow_runs r JOIN core.workflow_versions v
      ON v.tenant_id = r.tenant_id AND v.workflow_id = r.workflow_id AND v.version = r.workflow_version
    WHERE r.tenant_id = $1 AND r.id = $2 AND r.status IN ('running', 'waiting')
    FOR UPDATE OF r
  `, [scope.tenantId, scope.runId])
  return record && selectedRun.parse(record)
}

type Action = Extract<WorkflowWork, { kind: 'step' | 'timer' }>

export function workflowWorkToken(work: Action, state: RunState) {
  const token = state.tokens.find(candidate => candidate.id === work.tokenId)
  if (work.kind === 'step') return token?.status === 'active' && token.stepId === work.stepId ? token : undefined
  return token?.status === 'waiting' && !token.join ? token : undefined
}

async function resultAlreadyQueued(tx: OutboxTransaction, scope: RunScope, key: string) {
  const [existing] = await tx.query(`
    SELECT input_key FROM core.workflow_run_inputs WHERE tenant_id = $1 AND run_id = $2 AND input_key = $3
  `, [scope.tenantId, scope.runId, key])
  return Boolean(existing)
}

export function createWorkflowRuntime({ outbox, registries, assign, invoke, now = () => new Date() }: Operations) {
  return async (work: WorkflowWork, signal: AbortSignal): Promise<void> => {
    const { tenantId, runId } = work
    const scope = { tenantId, runId }
    const occurredAt = work.kind === 'advance' ? work.occurredAt : work.retry?.at ?? (work.kind === 'timer' ? work.at : work.occurredAt)
    signal.throwIfAborted()
    const requestId = newId('req')
    await outbox.transaction({ tenantId, actor: { kind: 'system' }, requestId, now: new Date(occurredAt) }, async tx => {
      const current = await currentRun(tx, scope)
      if (!current) return
      if (work.kind === 'advance') {
        const response = await readWorkflowResponse(tx, tenantId, current.submissionId)
        if (!response) return
        const functions = await workflowFunctions(tx, tenantId, registries)
        await advanceWorkflowRun(tx, scope, {
          evaluate(source, state, _scope, time) { return workflowEnvironment(response, time, functions).evaluate(source, state) },
          persist(_sql, scoped, effects) { return persistWorkflowEffects(tx, scoped, effects, assign) },
        })
        return
      }
      const token = workflowWorkToken(work, current.state)
      if (!token) return
      const step = current.definition.steps[token.stepId]
      if (!step) return
      const key = work.kind === 'step' ? 'enter:' + token.id : 'timer:' + (work.retry?.originalEventId ?? work.eventId)
      if (await resultAlreadyQueued(tx, scope, key) || await resultAlreadyQueued(tx, scope, workflowAttemptKey(work))) return
      const response = await readWorkflowResponse(tx, tenantId, current.submissionId, true)
      if (!response) return
      await tx.query('SAVEPOINT workflow_step_attempt')
      try {
        const result = await invoke({ tx, work, state: current.state, step, token, response, signal })
        signal.throwIfAborted()
        if (result) await acceptWorkflowInput(tx, scope, key, { occurredAt, input: { kind: 'stepResult', tokenId: token.id, result } })
      } catch {
        signal.throwIfAborted()
        await tx.query('ROLLBACK TO SAVEPOINT workflow_step_attempt')
        await retryWorkflowWork(tx, work, now())
      }
      await tx.query('RELEASE SAVEPOINT workflow_step_attempt')
      await recordWorkflowAttempt(tx, work)
    }, { id: work.eventId, correlationId: requestId })
  }
}
