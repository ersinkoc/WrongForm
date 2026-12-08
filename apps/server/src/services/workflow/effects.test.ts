import type { OutboxTransaction } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import type { TaskSpec } from '@wrongform/workflow-engine'
import { workflowDeadlineTimer } from './sla.js'
import { persistWorkflowEffects } from './effects.js'

const scope = { tenantId: 'tenant', workflowId: 'workflow', runId: 'run', submissionId: 'submission' }
const occurredAt = '2026-03-20T15:15:00Z'

function transaction() {
  const events: unknown[] = []
  const query = vi.fn<OutboxTransaction['query']>(async () => [])
  const tx = { query, emit(type, payload, options) {
    events.push({ type, payload, subject: options.subject })
    return Promise.resolve({ id: 'event', type, data: payload, version: 1, subject: options.subject, tenantId: scope.tenantId,
      occurredAt, actor: { type: 'system', id: null }, correlationId: 'request' })
  } } satisfies OutboxTransaction
  return { tx, events }
}

test('puts steps and timers into the same outbox without exposing submission values', async () => {
  const { tx, events } = transaction()
  await persistWorkflowEffects(tx, scope, [
    { kind: 'enterStep', stepId: 'st_start', tokenId: 'tok_1' },
    { kind: 'scheduleTimer', tokenId: 'tok_1', name: 'resume', at: occurredAt },
    { kind: 'subscribe', tokenId: 'tok_1', events: ['submission.updated'] },
  ], () => [])
  expect(events).toEqual([
    { type: 'core.workflow.step_requested', payload: { stepId: 'st_start', tokenId: 'tok_1' }, subject: { type: 'workflow_run', id: scope.runId } },
    { type: 'core.workflow.timer_requested', payload: { tokenId: 'tok_1', name: 'resume', at: occurredAt }, subject: { type: 'workflow_run', id: scope.runId } },
  ])
  expect(tx.query.mock.calls[0]?.[1]).toEqual([expect.any(String), scope.tenantId, scope.runId, 'tok_1', 'submission.updated', scope.submissionId])
})

test('inserts a scoped task and only closes its token on cancellation', async () => {
  const { tx, events } = transaction()
  const spec: TaskSpec = { kind: 'task', assignee: { kind: 'submitter' }, title: { en: 'Reply' }, allowedDecisions: ['done'], allowDelegate: false }
  const assign = vi.fn(() => [{ type: 'user' as const, id: 'assignee', stepId: 'st_task', dueAt: occurredAt }])
  await persistWorkflowEffects(tx, scope, [
    { kind: 'createTasks', tokenId: 'tok_1', tasks: [spec] }, { kind: 'cancelTasks', tokenId: 'tok_1' },
  ], assign)
  expect(assign).toHaveBeenCalledExactlyOnceWith(spec)
  expect(tx.query.mock.calls[0]?.[1]).toEqual([expect.any(String), scope.tenantId, scope.runId, 'tok_1', 'st_task', 'task', 'user', 'assignee', { ...spec }, occurredAt, null, null])
  expect(tx.query.mock.calls.slice(1).map(call => call[1])).toEqual([[scope.tenantId, scope.runId, 'tok_1'], [scope.tenantId, scope.runId, 'tok_1']])
  expect(events).toEqual([
    { type: 'workflow.task.created', payload: { runId: scope.runId, stepId: 'st_task' },
      subject: { type: 'workflow_task', id: expect.any(String) } },
    { type: 'core.workflow.timer_requested', payload: { tokenId: 'tok_1', name: workflowDeadlineTimer, at: occurredAt },
      subject: { type: 'workflow_run', id: scope.runId } },
  ])
})
