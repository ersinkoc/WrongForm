import type { OutboxTransaction } from '@wrongform/kernel'
import { acceptWorkflowInput } from './dispatch.js'
import type { WorkflowWork } from './dispatch.js'

type Action = Extract<WorkflowWork, { kind: 'step' | 'timer' }>
const retryDelayMinutes = [1, 5, 30]

export function workflowAttemptKey(work: Action): string {
  return `attempt:${work.retry?.originalEventId ?? work.eventId}:${work.retry?.attempt ?? 0}`
}

export async function recordWorkflowAttempt(tx: OutboxTransaction, work: Action) {
  await tx.query(`
    INSERT INTO core.workflow_run_inputs (tenant_id, run_id, input_key, input, processed_at)
    VALUES ($1,$2,$3,'{"kind":"workReceipt"}',statement_timestamp())
    ON CONFLICT (tenant_id, run_id, input_key) DO NOTHING
  `, [work.tenantId, work.runId, workflowAttemptKey(work)])
}

export async function retryWorkflowWork(tx: OutboxTransaction, work: Action, now: Date, failStep = true) {
  const attempt = work.retry?.attempt ?? 0
  const delay = retryDelayMinutes[attempt]
  if (delay === undefined) {
    if (!failStep) return
    await acceptWorkflowInput(tx, work, 'failed:' + workflowAttemptKey(work), {
      occurredAt: now.toISOString(), input: { kind: 'stepFailed', tokenId: work.tokenId },
    })
    return
  }
  const retry = {
    attempt: attempt + 1,
    originalEventId: work.retry?.originalEventId ?? work.eventId,
    at: new Date(now.getTime() + delay * 60_000).toISOString(),
  }
  const subject = { type: 'workflow_run', id: work.runId }
  const { tokenId } = work
  if (work.kind === 'step') {
    await tx.emit('core.workflow.step_requested', { tokenId, stepId: work.stepId, retry }, { subject })
  } else {
    await tx.emit('core.workflow.timer_requested', { tokenId, name: work.name, at: work.at, retry }, { subject })
  }
}
