import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor } from '@wrongform/kernel'
import { addBusinessDuration, durationMilliseconds } from '@wrongform/workflow-engine'
import type { TaskSpec } from '@wrongform/workflow-engine'
import type { RunScope } from './advance-job.js'

export const workflowDeadlineTimer = 'core.workflow.task_deadline'

const holidayDates = v.array(v.strictObject({ date: v.iso.date() }))

async function readHolidays(tx: SqlExecutor, tenantId: string, key: string): Promise<string[]> {
  const [dataset] = await tx.query(`
    SELECT id, active_version AS version FROM core.datasets WHERE tenant_id = $1 AND key = $2 AND archived_at IS NULL
  `, [tenantId, key])
  const active = v.strictObject({ id: v.string(), version: v.number().int().positive() }).safeParse(dataset)
  if (!active.success) throw new WfError('workflow.calendar_unavailable', 'The workflow holiday calendar is unavailable')
  const rows = await tx.query(`
    SELECT DISTINCT data ->> 'date' AS date FROM core.dataset_rows WHERE tenant_id = $1 AND dataset_id = $2 AND version = $3
  `, [tenantId, active.data.id, active.data.version])
  const parsed = holidayDates.safeParse(rows)
  if (!parsed.success) throw new WfError('workflow.calendar_unavailable', 'The workflow holiday calendar has invalid dates')
  return parsed.data.map(row => row.date)
}

export async function workflowSlaAt(tx: SqlExecutor, tenantId: string, sla: NonNullable<TaskSpec['sla']>,
  duration: string, enteredAt: string): Promise<string> {
  if (!sla.businessHours) return new Date(Date.parse(enteredAt) + durationMilliseconds(duration)).toISOString()
  const { holidaysDatasetKey, ...calendar } = sla.businessHours
  const holidays = holidaysDatasetKey ? await readHolidays(tx, tenantId, holidaysDatasetKey) : undefined
  return addBusinessDuration(enteredAt, duration, { ...calendar, ...(holidays && { holidays }) })
}

export async function workflowTaskDueAt(tx: SqlExecutor, tenantId: string, task: TaskSpec, enteredAt: string): Promise<string | undefined> {
  const { dueAt, sla } = task
  return dueAt ?? (sla && await workflowSlaAt(tx, tenantId, sla, sla.dueIn, enteredAt))
}

export async function expireWorkflowTasks(tx: OutboxTransaction, scope: RunScope, tokenId: string, at: string): Promise<boolean> {
  const expired = await tx.query(`
    UPDATE core.workflow_tasks SET status = 'expired'
    WHERE tenant_id = $1 AND run_id = $2 AND token_id = $3 AND status = 'open'
      AND due_at <= $4::timestamptz AND COALESCE(spec->'sla'->>'onTimeout', 'outcome') <> 'none'
    RETURNING id, due_at AS "dueAt"
  `, [scope.tenantId, scope.runId, tokenId, at])
  const row = v.strictObject({ id: v.string(), dueAt: v.date() })
  for (const raw of expired) {
    const { id, dueAt } = row.parse(raw)
    await tx.emit('workflow.sla.breached', { dueAt: dueAt.toISOString() }, { subject: { type: 'workflow_task', id } })
  }
  return expired.length > 0
}

const reminderPrefix = 'core.workflow.task_reminder:'

export function workflowReminderTimers(taskId: string, dueAt: string, schedule: NonNullable<NonNullable<TaskSpec['sla']>['remind']>) {
  const deadlines = new Set(schedule.map(({ before }) => new Date(Date.parse(dueAt) - durationMilliseconds(before)).toISOString()))
  return [...deadlines].sort().map(at => ({ name: reminderPrefix + taskId, at }))
}

export function workflowReminderTask(name: string): string | undefined {
  return name.startsWith(reminderPrefix) ? name.slice(reminderPrefix.length) : undefined
}

export async function remindWorkflowTask(tx: OutboxTransaction, scope: RunScope, tokenId: string, id: string, at: string) {
  const [updated] = await tx.query(`
    UPDATE core.workflow_tasks SET reminded_at = $5::timestamptz
    WHERE tenant_id = $1 AND run_id = $2 AND token_id = $3 AND id = $4 AND status = 'open'
      AND due_at > statement_timestamp() AND due_at > $5::timestamptz
      AND (reminded_at IS NULL OR reminded_at < $5::timestamptz)
    RETURNING step_id AS "stepId", due_at AS "dueAt"
  `, [scope.tenantId, scope.runId, tokenId, id, at])
  if (!updated) return
  const { stepId, dueAt } = v.strictObject({ stepId: v.string(), dueAt: v.date() }).parse(updated)
  await tx.emit('workflow.task.reminded', { runId: scope.runId, stepId, dueAt: dueAt.toISOString() }, { subject: { type: 'workflow_task', id } })
}
