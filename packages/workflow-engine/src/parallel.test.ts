import { assert, boolean, integer, property } from 'fast-check'
import { expect, test } from 'vitest'
import type { WorkflowDefinition, WorkflowStep } from './definition.js'
import { initialRunState, reduce } from './reduce.js'
import type { RunState, StepResult } from './reduce.js'

const now = '2026-03-16T12:15:00Z'
const env = { now, evaluate: () => true }
const step = (id: string, to: string): WorkflowStep =>
  ({ id, type: 'test-steps/continue', name: { en: id }, config: {}, transitions: [{ on: 'done', to }] })
function definition(steps: WorkflowDefinition['steps']): WorkflowDefinition {
  return { version: 1, start: 'st_fork', steps, trigger: { kind: 'manual' },
    settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } } }
}
function result(flow: WorkflowDefinition, state: RunState, tokenId: string, result: StepResult) {
  return reduce(flow, state, { kind: 'stepResult', tokenId, result }, env)
}
function token(state: RunState, stepId: string) {
  return state.tokens.find(entry => entry.stepId === stepId) ?? expect.unreachable()
}
const done = { complete: { outcome: 'done' } } as const

test('joins generated branches in any delivery order without retaining tokens', () => {
  assert(property(integer({ min: 2, max: 10 }), boolean(), (length, reverse) => {
    const branches = Array.from({ length }, (_, i) => 'st_branch_' + i)
    const flow = definition({
      st_fork: step('st_fork', '$end'), st_join: step('st_join', '$end'),
      ...Object.fromEntries(branches.map(branch => [branch, step(branch, 'st_join')])),
    })
    let state = reduce(flow, initialRunState(), { kind: 'start' }, env).state
    state = result(flow, state, token(state, 'st_fork').id, { fork: { branches } }).state
    expect(new Set(state.tokens.map(entry => entry.branch))).toEqual(new Set(branches))
    const ordered = reverse ? [...branches].reverse() : branches
    for (const [index, branch] of ordered.entries()) {
      state = result(flow, state, token(state, branch).id, done).state
      const arrival = state.tokens.find(entry => entry.stepId === 'st_join' && entry.branch === branch) ?? expect.unreachable()
      state = result(flow, state, arrival.id, { join: { mode: 'all', branches } }).state
      if (index + 1 < length) expect(state.tokens.find(entry => entry.id === arrival.id)?.status).toBe('waiting')
    }
    expect(state.outcome).toBe('completed')
    expect(state.tokens).toEqual([])
    expect(state.forks).toEqual([])
    expect(state.history).toHaveLength(length + 2)
  }))
})

test('an any join cancels waiting descendants without affecting the continuation', () => {
  const branches = ['st_fast', 'st_nested']
  const children = ['st_slow_a', 'st_slow_b']
  const flow = definition({
    st_fork: step('st_fork', '$end'), st_fast: step('st_fast', 'st_join'), st_nested: step('st_nested', '$end'),
    st_slow_a: step('st_slow_a', 'st_inner_join'), st_slow_b: step('st_slow_b', 'st_inner_join'),
    st_inner_join: step('st_inner_join', 'st_join'), st_join: step('st_join', 'st_after'), st_after: step('st_after', '$end'),
  })
  let state = reduce(flow, initialRunState(), { kind: 'start' }, env).state
  state = result(flow, state, token(state, 'st_fork').id, { fork: { branches } }).state
  state = result(flow, state, token(state, 'st_nested').id, { fork: { branches: children } }).state
  const slow = token(state, 'st_slow_a').id
  state = result(flow, state, slow, { wait: { events: ['submission.updated'] } }).state
  state = result(flow, state, token(state, 'st_fast').id, done).state
  const next = result(flow, state, token(state, 'st_join').id, { join: { mode: 'any', branches } })
  expect(next.effects).toEqual([{ kind: 'cancelTasks', tokenId: slow },
    { kind: 'enterStep', tokenId: token(next.state, 'st_after').id, stepId: 'st_after' }])
  expect(next.state.forks).toEqual([])
  expect(result(flow, next.state, slow, done).effects).toEqual([])
  expect(result(flow, next.state, token(next.state, 'st_after').id, done).state.outcome).toBe('completed')
})

test('a nested join returns one token to its parent branch', () => {
  const flow = definition({ st_fork: step('st_fork', '$end'), st_a: step('st_a', '$end'), st_nested: step('st_nested', '$end'),
    st_b: step('st_b', 'st_join'), st_c: step('st_c', 'st_join'), st_join: step('st_join', 'st_after'), st_after: step('st_after', '$end') })
  let state = reduce(flow, initialRunState(), { kind: 'start' }, env).state
  state = result(flow, state, token(state, 'st_fork').id, { fork: { branches: ['st_a', 'st_nested'] } }).state
  state = result(flow, state, token(state, 'st_nested').id, { fork: { branches: ['st_b', 'st_c'] } }).state
  state = result(flow, state, token(state, 'st_b').id, done).state
  state = result(flow, state, token(state, 'st_join').id, { join: { mode: 'any', branches: ['st_b', 'st_c'] } }).state
  expect(state.forks).toHaveLength(1)
  expect(token(state, 'st_after')).toMatchObject({ branchOf: 'tok_1', branch: 'st_nested' })
  expect(token(state, 'st_a')).toMatchObject({ branchOf: 'tok_1', branch: 'st_a' })
})

test('rejects unknown branches, invalid joins and direct branch termination', () => {
  const flow = definition({ st_fork: step('st_fork', '$end'), st_a: step('st_a', '$end'), st_b: step('st_b', '$end') })
  const state = reduce(flow, initialRunState(), { kind: 'start' }, env).state
  const start = token(state, 'st_fork').id
  expect(result(flow, state, start, { fork: { branches: ['st_a', 'st_missing'] } }).state.failure?.code).toBe('workflow.invalid_parallel')
  expect(result(flow, state, start, { join: { mode: 'all', branches: ['st_a', 'st_b'] } }).state.failure?.code).toBe('workflow.invalid_join')
  const fork = { fork: { branches: ['st_a', 'st_b'] } }
  expect(result(flow, { ...state, entries: 499 }, start, fork).state.failure?.code).toBe('workflow.entry_limit')
  const started = result(flow, state, start, fork).state
  expect(result(flow, started, token(started, 'st_a').id, done).state.failure?.code).toBe('workflow.unjoined_branch')
})
