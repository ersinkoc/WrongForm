import { v } from '@oxog/vld'
import { newId } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor } from '@wrongform/kernel'
import { workflowTaskIdSchema, workflowTaskSpecSchema } from '@wrongform/workflow-engine'
import type { RunScope } from './advance-job.js'
import { resolveWorkflowAssignees } from './assignees.js'
import { workflowReminderTimers } from './sla.js'

const timerPrefix = 'core.workflow.task_escalation:'
export const workflowEscalationTimer = (taskId: string): string => timerPrefix + taskId

export function workflowEscalationTask(name: string): string | undefined {
  return name.startsWith(timerPrefix) ? workflowTaskIdSchema.safeParse(name.slice(timerPrefix.length)).data : undefined
}

const stored = v.strictObject({
  stepId: v.string(), spec: workflowTaskSpecSchema, dueAt: v.date().nullable(),
})

export async function escalateWorkflowTask(tx: OutboxTransaction, scope: RunScope & {
  readonly workspaceId: string; readonly submissionId: string; evaluate(source: string): unknown
}, tokenId: string, id: string, at: string, authority: SqlExecutor = tx) {
  const values = [scope.tenantId, scope.runId, tokenId] as const
  const [record] = await tx.query(`
    SELECT t.step_id AS "stepId", t.spec, t.due_at AS "dueAt"
    FROM core.workflow_tasks t
    WHERE t.tenant_id = $1 AND t.run_id = $2 AND t.token_id = $3 AND t.id = $4 AND t.status = 'open'
      AND (t.due_at IS NULL OR (t.due_at > $5::timestamptz AND t.due_at > statement_timestamp()))
    FOR UPDATE
  `, [...values, id, at])
  if (!record) return
  const { stepId, spec, dueAt } = stored.parse(record)
  if (!spec.sla?.escalate) return
  const { escalate: { to, mode }, ...sla } = spec.sla
  const recipients = await resolveWorkflowAssignees(tx, scope, to, authority)
  const prior = await tx.query(`
    SELECT assignee_type AS "assigneeType", assignee_id AS "assigneeId", status, completed_by AS "completedBy"
    FROM core.workflow_tasks WHERE tenant_id = $1 AND run_id = $2 AND token_id = $3 AND status IN ('open','completed')
  `, values)
  const additions = recipients.filter(candidate => candidate.type !== 'email' && !prior.some(task =>
    (task.status === 'open' && task.assigneeType === candidate.type && task.assigneeId === candidate.id)
      || (candidate.type === 'user' && task.completedBy === candidate.id)))
  if (additions.length === 0) return
  if (mode === 'reassign') await tx.query(`
    UPDATE core.workflow_tasks SET status = 'escalated' WHERE tenant_id = $1 AND run_id = $2 AND token_id = $3 AND id = $4 AND status = 'open'
  `, [...values, id])
  const revised = { ...spec, assignee: to, sla }
  for (const recipient of additions) {
    const taskId = newId('wft')
    await tx.query(`
      INSERT INTO core.workflow_tasks (id, tenant_id, run_id, token_id, step_id, kind, assignee_type, assignee_id, spec, due_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::timestamptz)
    `, [taskId, ...values, stepId, spec.kind, recipient.type, recipient.id, revised, dueAt])
    await tx.emit('workflow.task.created', { runId: scope.runId, stepId, reason: 'escalation' }, { subject: { type: 'workflow_task', id: taskId } })
    if (dueAt && sla.remind) {
      for (const reminder of workflowReminderTimers(taskId, dueAt.toISOString(), sla.remind)) {
        if (Date.parse(reminder.at) <= Date.parse(at)) continue
        await tx.emit('core.workflow.timer_requested', { tokenId, ...reminder }, { subject: { type: 'workflow_run', id: scope.runId } })
      }
    }
  }
  await tx.emit('workflow.task.escalated', { runId: scope.runId, stepId, decision: mode }, { subject: { type: 'workflow_task', id } })
}
