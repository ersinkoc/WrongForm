import type { OutboxTransaction, SqlExecutor } from '@wrongform/kernel'
import type { TaskSpec } from '@wrongform/workflow-engine'
import { expect, test, vi } from 'vitest'
import { expireWorkflowTasks, workflowTaskDueAt } from './sla.js'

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
