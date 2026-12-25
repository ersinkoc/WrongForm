import { v } from '@oxog/vld'
import { newId, WfError } from '@wrongform/kernel'
import type { DatabasePools, Outbox, OutboxTransaction, SqlExecutor, WorkflowTaskRecord, WrongformKernel } from '@wrongform/kernel'
import { workflowDefinitionSchema, workflowRunStateSchema } from '@wrongform/workflow-engine'
import type { RunState, RunToken, StepResult, TaskSpec, WorkflowStep } from '@wrongform/workflow-engine'
import { workflowConditionLock } from '../scripts/workflow-conditions.js'
import type { IssueWorkflowAction } from './action-token.js'
import { advanceWorkflowRun } from './advance-job.js'
import type { RunScope } from './advance-job.js'
import { workflowStepDeferred } from './deferred.js'
import { acceptWorkflowInput } from './dispatch.js'
import type { WorkflowWork } from './dispatch.js'
import { persistWorkflowEffects } from './effects.js'
import type { Assign, Assignment } from './effects.js'
import { readWorkflowResponse, workflowEnvironment, workflowFunctions } from './environment.js'
import type { WorkflowResponse } from './environment.js'
import { escalateWorkflowTask, workflowEscalationTask } from './escalation.js'
import { expireWorkflowTasks, remindWorkflowTask, workflowDeadlineTimer, workflowReminderTask } from './sla.js'
import type { PrepareWorkflowReview } from './review.js'
import { writeWorkflowResponseMetadata } from './response-metadata.js'
import { recordWorkflowAttempt, retryWorkflowWork, workflowAttemptKey } from './failures.js'

const selectedRun = v.strictObject({ submissionId: v.string(), definition: workflowDefinitionSchema, state: workflowRunStateSchema,
  scriptLock: workflowConditionLock.exactOptional() })

interface WorkflowTaskWork {
  readonly kind: 'task'
  readonly tenantId: string
  readonly runId: string
  readonly occurredAt: string
  readonly task: WorkflowTaskRecord
  readonly all: readonly WorkflowTaskRecord[]
}

export interface InvokeWorkflowStep {
  readonly tx: OutboxTransaction
  readonly authority?: SqlExecutor
  readonly work: Action | WorkflowTaskWork
  readonly state: RunState
  readonly step: WorkflowStep
  readonly token: RunToken
  readonly response: WorkflowResponse
  readonly signal: AbortSignal
}

interface AssignedWorkflowDatabase {
  readonly tenantId: string
  readonly reference: string
  readonly primary: Pick<DatabasePools, 'withTenant'>
}

interface Operations {
  readonly outbox: Pick<Outbox, 'transaction'>
  readonly registries: WrongformKernel['registries']
  readonly assign: Assign
  readonly prepareReview?: PrepareWorkflowReview
  readonly issueExternalAction?: IssueWorkflowAction
  readonly now?: () => Date
  readonly requiredAssignment?: 'shared' | AssignedWorkflowDatabase
  invoke(context: InvokeWorkflowStep): Promise<StepResult | undefined>
}

export async function currentWorkflowRun(tx: OutboxTransaction, scope: RunScope) {
  const [record] = await tx.query(`
    SELECT r.submission_id AS "submissionId", r.state, v.definition, v.script_lock AS "scriptLock"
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

export async function resultAlreadyQueued(tx: OutboxTransaction, scope: RunScope, key: string) {
  const [existing] = await tx.query(`
    SELECT input_key FROM core.workflow_run_inputs WHERE tenant_id = $1 AND run_id = $2 AND input_key = $3
  `, [scope.tenantId, scope.runId, key])
  return Boolean(existing)
}

export function createWorkflowRuntime({ outbox, registries, assign, prepareReview, issueExternalAction, invoke, requiredAssignment,
  now = () => new Date() }: Operations) {
  return async (work: WorkflowWork, signal: AbortSignal): Promise<void> => {
    const { tenantId, runId } = work
    const scope = { tenantId, runId }
    const occurredAt = work.kind === 'advance' ? work.occurredAt : work.retry?.at ?? (work.kind === 'timer' ? work.at : work.occurredAt)
    signal.throwIfAborted()
    const requestId = newId('req')
    const transact = (primary?: SqlExecutor) => outbox.transaction({ tenantId, actor: { kind: 'system' }, requestId, now: new Date(occurredAt) }, async tx => {
      if (requiredAssignment === 'shared') {
        const [tenant] = await tx.query(`SELECT id FROM core.tenants
          WHERE id = $1 AND db_target = $2 AND status = 'active' FOR SHARE`, [tenantId, requiredAssignment])
        if (!tenant) return
      }
      const current = await currentWorkflowRun(tx, scope)
      if (!current) return
      const authority = primary ?? tx
      const readResponse = async (lock = false) => {
        const response = await readWorkflowResponse(tx, tenantId, current.submissionId, lock, authority)
        if (!response || authority === tx) return response
        const [workspace] = await authority.query(`SELECT id FROM core.workspaces
          WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL FOR SHARE`, [tenantId, response.workspaceId])
        return workspace ? response : undefined
      }
      if (work.kind === 'advance') {
        const response = await readResponse()
        if (!response) return
        const functions = await workflowFunctions(tx, tenantId, registries, current.scriptLock, authority)
        const assignments = new Map<TaskSpec, readonly Assignment[]>()
        const reviews = new Map<TaskSpec, NonNullable<Awaited<ReturnType<PrepareWorkflowReview>>>>()
        await advanceWorkflowRun(tx, scope, {
          evaluate(source, state, _scope, time) { return workflowEnvironment(response, time, functions).evaluate(source, state) },
          async prepare(input, state, scoped, time) {
            if (input.kind !== 'stepResult' || !('wait' in input.result) || !input.result.wait.tasks?.length) return input
            const token = state.tokens.find(entry => entry.id === input.tokenId && entry.status === 'active')
            if (!token) return input
            const env = workflowEnvironment(response, time, functions)
            const seen = new Set<string>()
            try {
              for (const task of input.result.wait.tasks) {
                if (task.kind === 'review') {
                  const review = await prepareReview?.(tx, tenantId, response, task, token.stepId, token.enteredAt, authority)
                  if (!review) return { kind: 'stepFailed', tokenId: token.id, reason: 'workflow.no_assignees' }
                  assignments.set(task, [review.assignment])
                  reviews.set(task, review)
                  continue
                }
                const resolved = await assign(tx, { ...scoped, workspaceId: response.workspaceId }, task, token.stepId, source => env.evaluate(source, state), token.enteredAt, authority)
                const assigned = resolved.filter(recipient => recipient.type !== 'email' || (task.kind === 'approval' && issueExternalAction))
                if (assigned.length === 0) return { kind: 'stepFailed', tokenId: token.id, reason: 'workflow.no_assignees' }
                assignments.set(task, assigned.filter(({ type, id }) => {
                  const key = type + ':' + id
                  if (seen.has(key)) return false
                  seen.add(key)
                  return true
                }))
              }
            } catch (error) {
              if (!(error instanceof WfError) || (error.code !== 'workflow.calendar_unavailable' && error.code !== 'workflow.no_editable_fields' && error.code !== 'validation.workflow_expression')) throw error
              return error.code === 'validation.workflow_expression'
                ? { kind: 'stepFailed', tokenId: token.id }
                : { kind: 'stepFailed', tokenId: token.id, reason: error.code }
            }
            return input
          },
          persist(_sql, scoped, effects, at) {
            return persistWorkflowEffects(tx, scoped, effects, task => assignments.get(task) ?? [], async outcome => {
              const status = current.definition.settings.endStatus?.[outcome]
              if (status === undefined) return
              try {
                await writeWorkflowResponseMetadata({ tx, authority, response, signal, work }, response.id, { status })
              } catch (error) {
                if (!(error instanceof WfError) || error.code !== 'validation.submission_metadata') throw error
                await tx.emit('workflow.run.status_not_applied', { submissionId: response.id, status }, { subject: { type: 'workflow_run', id: runId } })
              }
            }, async (taskId, task) => {
              await reviews.get(task)?.persist(taskId)
            }, issueExternalAction && ((taskId, dueAt) => issueExternalAction(scoped.tenantId, taskId, at, dueAt)))
          },
        })
        return
      }
      if (await resultAlreadyQueued(tx, scope, 'cancel')) return
      const token = workflowWorkToken(work, current.state)
      if (!token) return
      const step = current.definition.steps[token.stepId]
      if (!step) return
      const key = work.kind === 'step' ? 'enter:' + token.id : 'timer:' + (work.retry?.originalEventId ?? work.eventId)
      if (await resultAlreadyQueued(tx, scope, key) || await resultAlreadyQueued(tx, scope, workflowAttemptKey(work))) return
      const escalation = work.kind === 'timer' && workflowEscalationTask(work.name)
      const reminder = work.kind === 'timer' && workflowReminderTask(work.name)
      const deadline = work.kind === 'timer' && work.name === workflowDeadlineTimer
      if ((deadline || reminder || escalation) && await resultAlreadyQueued(tx, scope, 'task:' + token.id)) return
      const response = await readResponse(true)
      if (!response) return
      await tx.query('SAVEPOINT workflow_step_attempt')
      try {
        if (escalation && work.kind === 'timer') {
          const functions = await workflowFunctions(tx, tenantId, registries, current.scriptLock, authority)
          const environment = workflowEnvironment(response, work.at, functions)
          await escalateWorkflowTask(tx, { ...scope, workspaceId: response.workspaceId, submissionId: response.id,
            evaluate: source => environment.evaluate(source, current.state) }, token.id, escalation, work.at, authority)
        } else if (reminder && work.kind === 'timer') {
          await remindWorkflowTask(tx, scope, token.id, reminder, work.at)
        } else {
          const active = !deadline || await expireWorkflowTasks(tx, scope, token.id, work.at)
          const invocation = deadline ? { ...work, name: 'timeout' } : work
          const result = active ? await invoke({ tx, ...(authority !== tx && { authority }), work: invocation, state: current.state, step, token, response, signal }) : undefined
          if (result) await acceptWorkflowInput(tx, scope, key, { occurredAt, input: { kind: 'stepResult', tokenId: token.id, result } })
        }
        signal.throwIfAborted()
      } catch (error) {
        signal.throwIfAborted()
        if (error === workflowStepDeferred) {
          await tx.query('RELEASE SAVEPOINT workflow_step_attempt')
          return
        }
        await tx.query('ROLLBACK TO SAVEPOINT workflow_step_attempt')
        await retryWorkflowWork(tx, work, now(), !reminder && !escalation)
      }
      await tx.query('RELEASE SAVEPOINT workflow_step_attempt')
      await recordWorkflowAttempt(tx, work)
    }, { id: work.eventId, correlationId: requestId })
    if (!requiredAssignment || requiredAssignment === 'shared') {
      await transact()
      return
    }
    if (requiredAssignment.tenantId !== tenantId) return
    await requiredAssignment.primary.withTenant(tenantId, async authority => {
      const [current] = await authority.query(`SELECT id FROM core.tenants
        WHERE id = $1 AND db_target = $2 AND status = 'active' FOR SHARE`, [tenantId, 'dedicated:' + requiredAssignment.reference])
      if (current) await transact(authority)
    })
  }
}
