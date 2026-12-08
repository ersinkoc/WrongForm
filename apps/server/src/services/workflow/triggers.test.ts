import { createRegistryCatalog, emptySchema, newId } from '@wrongform/kernel'
import type { OutboxTransaction } from '@wrongform/kernel'
import type { WorkflowDefinition } from '@wrongform/workflow-engine'
import { expect, test, vi } from 'vitest'
import { workflowEnvironment } from './environment.js'
import type { WorkflowResponse } from './environment.js'
import { matchesCoreWorkflowTrigger, startWorkflowRun } from './triggers.js'

const now = '2026-03-20T23:15:00Z'
const tenantId = newId('tnt')
const id = newId('wfl')
const oldId = newId('wfr')
const response: WorkflowResponse = {
  id: 'sub', formId: 'form', workspaceId: 'workspace', versionId: 'version', status: 'new', number: 2, tags: ['tag'],
  assigneeId: null, createdAt: new Date(now), updatedAt: new Date(now), schema: emptySchema('tr'), values: { total: 250 },
  timezone: 'Europe/Istanbul', classification: 'billing',
  statuses: [{ key: 'new' }],
}
const definition: WorkflowDefinition = {
  version: 1, start: 'st_begin', steps: {}, trigger: { kind: 'manual' },
  settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
}
const registries = createRegistryCatalog(() => new Set())

function outbox(batches: readonly (readonly Record<string, unknown>[])[]) {
  const ordered = [...batches]
  return {
    query: vi.fn<OutboxTransaction['query']>(async () => ordered.shift() ?? []),
    emit: vi.fn<OutboxTransaction['emit']>(async (type, data, { subject }) => ({
      id: newId('evt'), version: 1, type, data, subject, tenantId, occurredAt: now,
      actor: { type: 'system', id: null }, correlationId: 'ref',
    })),
  }
}

test('replays a tenant-scoped trigger and atomically requests advance only once', async () => {
  const first = outbox([[{ id: 'new' }], [{ id: 'new' }], [{ input_key: 'start' }]])
  const run = await startWorkflowRun(first, tenantId, response, { id, version: 2, definition }, 'event', now, registries)
  expect(run).toMatch(/^wfr_/u)
  expect(first.query.mock.calls[0]?.[1]).toEqual([run, tenantId, id, 2, response.id, 'event',
    { tokens: [], forks: [], history: [], entries: 0, vars: {} }, now])
  expect(first.emit.mock.calls.map(call => call[0])).toEqual(['core.workflow.advance_requested', 'workflow.run.started'])
  const replay = outbox([[], [{ id: oldId }]])
  expect(await startWorkflowRun(replay, tenantId, response, { id, version: 2, definition }, 'event', now, registries)).toBe(oldId)
  expect(replay.emit).not.toHaveBeenCalled()
})

test('filters status triggers and shares the original response and event time in expressions', async () => {
  expect(matchesCoreWorkflowTrigger({ kind: 'submission.status_changed', to: ['reviewed'] },
    { type: 'submission.status_changed', data: { to: 'reviewed' } })).toBe(true)
  expect(matchesCoreWorkflowTrigger({ kind: 'submission.status_changed', to: ['reviewed'] },
    { type: 'submission.status_changed', data: { to: 'new' } })).toBe(false)
  expect(matchesCoreWorkflowTrigger({ kind: 'manual' }, { type: 'submission.created', data: {} })).toBe(false)
  const { evaluate } = workflowEnvironment(response, now, new Map())
  expect(evaluate('total == 250 and $submission.ai.classification == "billing" and $today == "2026-03-21"', { history: [], vars: {} })).toBe(true)
  const refused = outbox([[]])
  expect(await startWorkflowRun(refused, tenantId, response, { id, version: 2, definition: { ...definition, condition: 'false' } },
    'event', now, registries)).toBeUndefined()
  expect(refused.emit).not.toHaveBeenCalled()
})
