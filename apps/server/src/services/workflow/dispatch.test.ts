import { EventConsumers, newId } from '@wrongform/kernel'
import type { OutboxTransaction, PluginJobQueue } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { acceptWorkflowInput, registerWorkflowWorkRequests } from './dispatch.js'

const time = '2026-03-20T15:15:00Z'
const tenantId = newId('tnt')
const runId = newId('wfr')
const signal = new AbortController().signal
const event = {
  id: newId('evt'), tenantId, type: 'core.workflow.timer_requested', occurredAt: time,
  actor: { type: 'system' as const, id: null }, subject: { type: 'workflow_run', id: runId },
  version: 1, correlationId: 'ref', data: { tokenId: 'tok_1', name: 'resume', at: '2026-03-21T15:15:00Z' },
}

function transaction(added: boolean) {
  const results = [[{ id: runId }], added ? [{ input_key: 'start' }] : []]
  const emit = vi.fn<OutboxTransaction['emit']>(async () => event)
  return { emit, query: vi.fn<OutboxTransaction['query']>(async () => results.shift() ?? []) }
}

test('creates an advance dispatch in the same transaction only when an input is new', async () => {
  const scope = { tenantId, runId }
  const input = { occurredAt: time, input: { kind: 'start' as const } }
  const accepted = transaction(true)
  expect(await acceptWorkflowInput(accepted, scope, 'start', input)).toBe(true)
  expect(accepted.emit).toHaveBeenCalledExactlyOnceWith('core.workflow.advance_requested', { inputKey: 'start' }, { subject: event.subject })
  const duplicate = transaction(false)
  expect(await acceptWorkflowInput(duplicate, scope, 'start', input)).toBe(false)
  expect(duplicate.emit).not.toHaveBeenCalled()
})

test('queues the exact same deterministic job after redelivery and schedules timers at their intended time', async () => {
  const consumer = new EventConsumers()
  const send = vi.fn<PluginJobQueue['send']>(async () => 'job')
  const tx = transaction(true)
  registerWorkflowWorkRequests(consumer, { send })
  const handler = consumer.match(event.type)[0]?.handler ?? expect.unreachable()
  await handler(event, { signal, now: new Date(time), transaction: tx })
  await handler(event, { signal, now: new Date(time), transaction: tx })
  expect(send.mock.calls[0]).toEqual(send.mock.calls[1])
  expect(send.mock.calls[0]).toEqual(['core.workflow.work', {
    kind: 'timer', eventId: event.id, runId, tenantId, occurredAt: time, ...event.data,
  }, expect.objectContaining({ id: expect.any(String), startAfter: new Date(event.data.at) })])
  await handler({ ...event, tenantId: null }, { signal, now: new Date(time), transaction: tx })
  expect(send).toHaveBeenCalledTimes(2)
})
