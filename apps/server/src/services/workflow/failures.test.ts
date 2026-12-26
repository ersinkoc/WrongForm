import { newId } from '@wrongform/kernel'
import type { OutboxTransaction } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import type { WorkflowWork } from './dispatch.js'
import { retryWorkflowWork, workflowAttemptKey } from './failures.js'

const now = new Date('2026-03-20T15:15:00Z')
const work = {
  kind: 'step', tenantId: newId('tnt'), runId: newId('wfr'), eventId: newId('evt'), occurredAt: now.toISOString(),
  stepId: 'st_check', tokenId: 'tok_1',
} satisfies WorkflowWork

test('keeps the original delivery identity and schedules all three domain retry intervals', async () => {
  const subject = { type: 'workflow_run', id: work.runId }
  const emit = vi.fn<OutboxTransaction['emit']>()
  const tx = { query: vi.fn<OutboxTransaction['query']>(), emit }
  const retryOne = { attempt: 1, originalEventId: work.eventId, at: '2026-03-20T15:16:00.000Z' }
  const retryTwo = { attempt: 2, originalEventId: work.eventId, at: '2026-03-20T15:20:00.000Z' }
  const retryThree = { attempt: 3, originalEventId: work.eventId, at: '2026-03-20T15:45:00.000Z' }
  await retryWorkflowWork(tx, work, now)
  await retryWorkflowWork(tx, { ...work, eventId: newId('evt'), retry: retryOne }, now)
  await retryWorkflowWork(tx, { ...work, eventId: newId('evt'), retry: retryTwo }, now)
  expect(emit.mock.calls).toEqual([retryOne, retryTwo, retryThree].map(retry =>
    ['core.workflow.step_requested', { stepId: work.stepId, tokenId: work.tokenId, retry }, { subject }]))

  const last = { ...work, eventId: newId('evt'), retry: retryThree }
  expect(workflowAttemptKey(last)).toBe(`attempt:${work.eventId}:3`)
  tx.query.mockResolvedValueOnce([{ id: work.runId }]).mockResolvedValueOnce([{ input_key: 'failed' }])
  await retryWorkflowWork(tx, last, now)
  expect(tx.query.mock.calls[1]?.[1]).toEqual([work.tenantId, work.runId, 'failed:' + workflowAttemptKey(last),
    { occurredAt: now.toISOString(), input: { kind: 'stepFailed', tokenId: work.tokenId } }])
  expect(emit).toHaveBeenLastCalledWith('core.workflow.advance_requested', { inputKey: 'failed:' + workflowAttemptKey(last) }, { subject })
})

test('does not emit stepFailed when auxiliary timer retries are exhausted', async () => {
  const emit = vi.fn<OutboxTransaction['emit']>()
  const tx = { query: vi.fn<OutboxTransaction['query']>(), emit }
  const auxiliary = {
    kind: 'timer' as const, tenantId: work.tenantId, runId: work.runId, eventId: newId('evt'),
    name: 'core.workflow.task_escalation:wft_01J00000000000000000000001', at: now.toISOString(), tokenId: work.tokenId,
    retry: { attempt: 3, originalEventId: work.eventId, at: now.toISOString() },
  }
  await retryWorkflowWork(tx, auxiliary, now, false)
  expect(tx.query).not.toHaveBeenCalled()
  expect(emit).not.toHaveBeenCalled()
})
