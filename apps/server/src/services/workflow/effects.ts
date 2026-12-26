import { newId } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor } from '@wrongform/kernel'
import type { Effect, TaskSpec } from '@wrongform/workflow-engine'
import type { IssueWorkflowAction } from './action-token.js'
import type { EffectScope } from './advance-job.js'
import { workflowDeadlineTimer, workflowReminderTimers } from './sla.js'
import { workflowEscalationTimer } from './escalation.js'

export interface Assignment {
  readonly type: 'user' | 'role' | 'email'
  readonly id: string
  readonly stepId: string
  readonly dueAt?: string
  readonly escalationAt?: string
}

type TaskCreated = (taskId: string, task: TaskSpec) => Promise<void>

export type Assign = (tx: OutboxTransaction, scope: EffectScope & { readonly workspaceId: string }, task: TaskSpec, stepId: string, evaluate: (source: string) => unknown, enteredAt: string, authority?: SqlExecutor) => Promise<readonly Assignment[]>

async function createTasks(tx: OutboxTransaction, scope: EffectScope,
  effect: Extract<Effect, { kind: 'createTasks' }>, assign: (task: TaskSpec) => readonly Assignment[], onTaskCreated?: TaskCreated,
  issueAction?: (taskId: string, dueAt?: string) => ReturnType<IssueWorkflowAction>): Promise<void> {
  const deadlines = new Set<string>()
  for (const task of effect.tasks) {
    const assignments = assign(task)
    for (const entry of assignments) {
      const taskId = newId('wft')
      const dueAt = entry.dueAt ?? task.dueAt
      if (dueAt && task.sla?.onTimeout !== 'none') deadlines.add(dueAt)
      const action = entry.type === 'email' && task.kind === 'approval' ? issueAction?.(taskId, dueAt) : undefined
      await tx.query(`
        INSERT INTO core.workflow_tasks (id, tenant_id, run_id, token_id, step_id, kind, assignee_type, assignee_id, spec, due_at, action_token_hash, action_token_expires_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::timestamptz,$11,$12::timestamptz)
      `, [taskId, scope.tenantId, scope.runId, effect.tokenId, entry.stepId, task.kind, entry.type, entry.id, { ...task }, dueAt ?? null, action?.digest ?? null, action?.expiresAt ?? null])
      await onTaskCreated?.(taskId, task)
      if (action) await tx.emit('core.workflow.action_email_requested', {}, { subject: { type: 'workflow_task', id: taskId } })
      await tx.emit('workflow.task.created', { runId: scope.runId, stepId: entry.stepId }, { subject: { type: 'workflow_task', id: taskId } })
      if (dueAt && task.sla?.remind) {
        for (const reminder of workflowReminderTimers(taskId, dueAt, task.sla.remind)) {
          await tx.emit('core.workflow.timer_requested', { tokenId: effect.tokenId, ...reminder }, {
            subject: { type: 'workflow_run', id: scope.runId },
          })
        }
      }
      if (entry.escalationAt) {
        await tx.emit('core.workflow.timer_requested', { tokenId: effect.tokenId, name: workflowEscalationTimer(taskId), at: entry.escalationAt }, {
          subject: { type: 'workflow_run', id: scope.runId },
        })
      }
    }
  }
  for (const at of deadlines) {
    await tx.emit('core.workflow.timer_requested', { tokenId: effect.tokenId, name: workflowDeadlineTimer, at }, {
      subject: { type: 'workflow_run', id: scope.runId },
    })
  }
}

async function cancelToken(tx: OutboxTransaction, scope: EffectScope, tokenId: string): Promise<void> {
  const values = [scope.tenantId, scope.runId, tokenId]
  await tx.query(`
    UPDATE core.workflow_tasks SET status = 'cancelled'
    WHERE tenant_id = $1 AND run_id = $2 AND token_id = $3 AND status = 'open'
  `, values)
  await tx.query(`
    UPDATE core.workflow_waits SET closed_at = statement_timestamp()
    WHERE tenant_id = $1 AND run_id = $2 AND token_id = $3 AND closed_at IS NULL
  `, values)
}

export async function persistWorkflowEffects(tx: OutboxTransaction, scope: EffectScope, effects: readonly Effect[], assignments: (task: TaskSpec) => readonly Assignment[],
  onEnd?: (outcome: Extract<Effect, { kind: 'endRun' }>['outcome']) => Promise<void>, onTaskCreated?: TaskCreated, issueAction?: (taskId: string, dueAt?: string) => ReturnType<IssueWorkflowAction>): Promise<void> {
  const subject = { type: 'workflow_run', id: scope.runId }
  for (const effect of effects) {
    switch (effect.kind) {
      case 'enterStep': {
        const { tokenId, stepId } = effect
        await tx.emit('core.workflow.step_requested', { tokenId, stepId }, { subject })
        break
      }
      case 'scheduleTimer': {
        const { tokenId, name, at } = effect
        await tx.emit('core.workflow.timer_requested', { tokenId, name, at }, { subject })
        break
      }
      case 'createTasks': await createTasks(tx, scope, effect, assignments, onTaskCreated, issueAction); break
      case 'cancelTasks': await cancelToken(tx, scope, effect.tokenId); break
      case 'subscribe':
        for (const event of effect.events) {
          await tx.query(`
            INSERT INTO core.workflow_waits (id, tenant_id, run_id, token_id, event_type, subject_id)
            VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (tenant_id, run_id, token_id, event_type, subject_id) DO NOTHING
          `, [newId('wfw'), scope.tenantId, scope.runId, effect.tokenId, event, scope.submissionId])
        }
        break
      case 'endRun':
        await onEnd?.(effect.outcome)
        await tx.emit('workflow.run.completed', { submissionId: scope.submissionId, outcome: effect.outcome }, { subject })
        break
      case 'failRun':
        await tx.emit('workflow.run.failed', { submissionId: scope.submissionId, outcome: effect.code }, { subject })
        break
    }
  }
}
