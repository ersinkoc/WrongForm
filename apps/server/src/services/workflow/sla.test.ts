import type { OutboxTransaction, SqlExecutor } from '@wrongform/kernel'
import type { TaskSpec } from '@wrongform/workflow-engine'
import { expect, test, vi } from 'vitest'
import { persistWorkflowEffects } from './effects.js'
import { expireWorkflowTasks, remindWorkflowTask, workflowReminderTask, workflowReminderTimers, workflowTaskDueAt } from './sla.js'

const startedAt = '2026-03-20T15:00:00Z'
const task = { kind: 'approval', assignee: { kind: 'submitter' }, title: { en: 'Review' },
  allowedDecisions: ['approved'], allowDelegate: false } satisfies TaskSpec

test('calculates an elapsed deadline and a business deadline across a weekend and tenant holiday', async () => {
  const query = vi.fn<SqlExecutor['query']>()
  const tx = { query }
  await expect(workflowTaskDueAt(tx, 'tenant', { ...task, sla: { dueIn: 'PT2H', onTimeout: 'outcome' } }, startedAt))
    .resolves.toBe('2026-03-20T17:00:00.000Z')
  expect(query).not.toHaveBeenCalled()
  query.mockResolvedValueOnce([{ id: 'calendar', version: 3 }]).mockResolvedValueOnce([{ date: '2026-03-23' }])
  await expect(workflowTaskDueAt(tx, 'tenant', { ...task, sla: { dueIn: 'PT4H', onTimeout: 'outcome',
    businessHours: { timezone: 'UTC', days: [1, 2, 3, 4, 5], from: '09:00', to: '17:00', holidaysDatasetKey: 'holidays' } },
  }, startedAt)).resolves.toBe('2026-03-24T11:00:00.000Z')
  expect(query.mock.calls.map(call => call[1])).toEqual([['tenant', 'holidays'], ['tenant', 'calendar', 3]])
})

test('emits a deadline event once for every task actually expired', async () => {
  const query = vi.fn<OutboxTransaction['query']>().mockResolvedValueOnce([{ id: 'task', dueAt: new Date(startedAt) }]).mockResolvedValueOnce([])
  const emit = vi.fn<OutboxTransaction['emit']>()
  const input = { tenantId: 'tenant', runId: 'run' }
  await expect(expireWorkflowTasks({ query, emit }, input, 'tok_1', startedAt)).resolves.toBe(true)
  await expect(expireWorkflowTasks({ query, emit }, input, 'tok_1', startedAt)).resolves.toBe(false)
  expect(emit).toHaveBeenCalledExactlyOnceWith('workflow.sla.breached', { dueAt: new Date(startedAt).toISOString() },
    { subject: { type: 'workflow_task', id: 'task' } })
})

test('orders and deduplicates all reminder instants and issues an event for an eligible task', async () => {
  const timers = workflowReminderTimers('task', startedAt, [{ before: 'PT1H' }, { before: 'PT2H' }, { before: 'PT1H' }])
  expect(timers).toEqual([
    { name: 'core.workflow.task_reminder:task', at: '2026-03-20T13:00:00.000Z' },
    { name: 'core.workflow.task_reminder:task', at: '2026-03-20T14:00:00.000Z' },
  ])
  expect(workflowReminderTask(timers[0]?.name ?? '')).toBe('task')
  expect(workflowReminderTask('timeout')).toBeUndefined()
  const at = timers[0]?.at ?? expect.unreachable('Expected a reminder')
  const tx = {
    query: vi.fn<OutboxTransaction['query']>().mockResolvedValueOnce([{ stepId: 'st_approval', dueAt: new Date(startedAt) }]).mockResolvedValueOnce([]),
    emit: vi.fn<OutboxTransaction['emit']>(),
  }
  const scope = { tenantId: 'tenant', runId: 'run' }
  await remindWorkflowTask(tx, scope, 'tok_1', 'task', at)
  await remindWorkflowTask(tx, scope, 'tok_1', 'task', at)
  expect(tx.emit).toHaveBeenCalledExactlyOnceWith('workflow.task.reminded',
    { runId: 'run', stepId: 'st_approval', dueAt: new Date(startedAt).toISOString() }, { subject: { type: 'workflow_task', id: 'task' } })
  expect(tx.query.mock.calls[0]?.[1]).toEqual(['tenant', 'run', 'tok_1', 'task', at])
})

test('does not schedule deadline timers or expire tasks when sla.onTimeout is none', async () => {
  const emitted: Array<{ name: string; payload: unknown }> = []
  const tx = {
    query: vi.fn<OutboxTransaction['query']>().mockResolvedValue([]),
    emit: vi.fn<OutboxTransaction['emit']>(async (name, payload) => {
      emitted.push({ name, payload })
      return undefined as never
    }),
  }
  await persistWorkflowEffects(
    tx,
    { tenantId: 'tenant', runId: 'run', workflowId: 'wf', submissionId: 'sub' },
    [{ kind: 'createTasks', tokenId: 'tok_1', tasks: [{ ...task, sla: { dueIn: 'PT2H', onTimeout: 'none' } }] }],
    () => [{ type: 'user', id: 'usr_1', stepId: 'st_1', dueAt: startedAt }],
  )
  expect(emitted.filter(event => (event.payload as { name?: string }).name === 'core.workflow.task_deadline')).toEqual([])
  tx.query.mockClear()
  await expireWorkflowTasks(tx, { tenantId: 'tenant', runId: 'run' }, 'tok_1', startedAt)
  expect(tx.query.mock.calls[0]?.[0]).toMatch(/COALESCE\(spec->'sla'->>'onTimeout',\s*'outcome'\)\s*<>\s*'none'/u)
})
