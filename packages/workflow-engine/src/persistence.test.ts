import { expect, test } from 'vitest'
import { workflowRunInputSchema, workflowRunStateSchema } from './persistence.js'
import { initialRunState } from './reduce.js'

const now = '2026-03-20T15:00:00Z'

test('validates canonical persisted state on Node and Chromium', () => {
  const clean = initialRunState()
  expect(workflowRunStateSchema.parse(clean)).toEqual(clean)
  const branched = {
    ...clean, entries: 3,
    tokens: [{ id: 'tok_3', stepId: 'st_left', status: 'waiting', enteredAt: now, branchOf: 'tok_1', branch: 'st_left' }],
    forks: [{ id: 'tok_1', branches: ['st_left', 'st_right'] }],
    history: [{ stepId: 'st_start', tokenId: 'tok_1', outcome: 'done', at: now, data: { valid: true } }],
  }
  expect(workflowRunStateSchema.parse(branched)).toEqual(branched)
  expect(workflowRunStateSchema.safeParse({ ...clean, entries: 501 }).success).toBe(false)
  expect(workflowRunStateSchema.safeParse({ ...branched, history: [{ ...branched.history[0], at: 'invalid' }] }).success).toBe(false)
  expect(workflowRunStateSchema.safeParse({ ...clean, vars: { invalid: Symbol() } }).success).toBe(false)
})

test('validates persisted wait, completion, control and cancellation inputs', () => {
  expect(workflowRunInputSchema.safeParse({ kind: 'cancel', actor: { kind: 'system' } }).success).toBe(true)
  for (const result of [{ complete: { outcome: 'done', data: { label: 'billing' } } },
    { fork: { branches: ['st_left', 'st_right'] } }, { join: { mode: 'all', branches: ['st_left', 'st_right'] } },
    { wait: { events: ['submission.updated'], timers: [{ name: 'resume', at: now }],
      tasks: [{ kind: 'review', title: { en: 'Review' }, assignee: { kind: 'submitter' }, allowedDecisions: ['done'], allowDelegate: false }] } },
  ]) {
    expect(workflowRunInputSchema.safeParse({ kind: 'stepResult', tokenId: 'tok_12', result }).success).toBe(true)
  }
  expect(workflowRunInputSchema.safeParse({ kind: 'stepResult', tokenId: 'anything', result: { complete: { outcome: 'done' } } }).success).toBe(false)
  expect(workflowRunInputSchema.safeParse({ kind: 'stepResult', tokenId: 'tok_1', result: { wait: { events: [], timers: [{ name: 'resume', at: 'bad' }] } } }).success).toBe(false)
})
