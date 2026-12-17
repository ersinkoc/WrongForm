import { describe, expect, test, vi } from 'vitest'
import type { SqlExecutor } from '@wrongform/kernel'
import { initialRunState } from '@wrongform/workflow-engine'
import type { RunState } from '@wrongform/workflow-engine'
import { advanceWorkflowRun, enqueueWorkflowInput } from './advance-job.js'

const scope = { tenantId: 'tenant', runId: 'run' }
const occurredAt = '2026-03-20T15:00:00Z'
const definition = { version: 1, start: 'st_start', steps: {
  st_start: { id: 'st_start', type: 'workflow-core-steps/task', name: { en: 'Task' }, config: {}, transitions: [{ on: 'done', to: '$end' }] },
}, trigger: { kind: 'manual' }, settings: { allowCancel: false, tracking: { enabled: false, showSteps: 'none' } } }
const run = { workflowId: 'wf', submissionId: 'sub', definition, state: initialRunState() }

function executor(batches: readonly (readonly Record<string, unknown>[])[]) {
  const queue = [...batches]
  const query = vi.fn<SqlExecutor['query']>(async () => queue.shift() ?? [])
  return { query }
}

describe('workflow work coordinator', () => {
  test('locks and claims an online workflow before appending the immutable input', async () => {
    const tx = executor([[{ id: 'run' }], [{ input_key: 'start' }]])
    await expect(enqueueWorkflowInput(tx, scope, 'start', { occurredAt, input: { kind: 'start' } })).resolves.toBe(true)
    expect(tx.query.mock.calls[0]?.[0]).toContain('FOR UPDATE')
    expect(tx.query.mock.calls[1]?.[0]).toContain('ON CONFLICT')
    expect(tx.query.mock.calls[1]?.[1]).toEqual(['tenant', 'run', 'start', { occurredAt, input: { kind: 'start' } }])
  })

  test('persists effects and state before marking the original input consumed', async () => {
    const tx = executor([[run], [{ inputKey: 'start', input: { occurredAt, input: { kind: 'start' } } }]])
    const persist = vi.fn(async () => undefined)
    await expect(advanceWorkflowRun(tx, scope, { evaluate: () => true, persist })).resolves.toBe(true)
    expect(persist).toHaveBeenCalledExactlyOnceWith(tx, { ...scope, workflowId: 'wf', submissionId: 'sub' },
      [{ kind: 'enterStep', stepId: 'st_start', tokenId: 'tok_1' }], occurredAt)
    expect(tx.query.mock.calls[2]?.[1]).toEqual(['tenant', 'run', {
      ...initialRunState(), entries: 1, tokens: [{ id: 'tok_1', stepId: 'st_start', status: 'active', enteredAt: occurredAt }],
    }, 'running', null, '{}'])
    expect(tx.query.mock.calls[3]?.[1]).toEqual(['tenant', 'run', 'start'])
  })

  test('never acknowledges a failed effect or missing input', async () => {
    const tx = executor([[run], [{ inputKey: 'start', input: { occurredAt, input: { kind: 'start' } } }]])
    const failure = new Error('forced transaction rollback')
    await expect(advanceWorkflowRun(tx, scope, { evaluate: () => true, async persist() { throw failure } })).rejects.toBe(failure)
    expect(tx.query).toHaveBeenCalledTimes(2)
    const empty = executor([[run], []])
    const persist = vi.fn(async () => undefined)
    await expect(advanceWorkflowRun(empty, scope, { evaluate: () => true, persist })).resolves.toBe(false)
    expect(persist).not.toHaveBeenCalled()
  })
})

test('keeps the original and earliest all-join entry times beside completed workflow history', async () => {
  const startedAt = '2026-03-20T14:00:00Z'
  const joinedAt = '2026-03-20T14:30:00Z'
  const state: RunState = {
    ...initialRunState(), entries: 4, forks: [{ id: 'tok_1', branches: ['st_left', 'st_right'] }],
    tokens: [
      { id: 'tok_3', stepId: 'st_start', enteredAt: startedAt, status: 'waiting', branchOf: 'tok_1', branch: 'st_left', join: 'all' },
      { id: 'tok_4', stepId: 'st_start', enteredAt: joinedAt, status: 'active', branchOf: 'tok_1', branch: 'st_right' },
    ],
  }
  const input = { kind: 'stepResult', tokenId: 'tok_4', result: { join: { mode: 'all', branches: ['st_left', 'st_right'] } } }
  const tx = executor([[{ ...run, state }], [{ inputKey: 'joined', input: { occurredAt, input } }]])
  await expect(advanceWorkflowRun(tx, scope, { evaluate: () => true, persist: async () => {} })).resolves.toBe(true)
  expect(tx.query.mock.calls[2]?.[1]?.[5]).toBe(JSON.stringify({ tok_4: startedAt }))
})
