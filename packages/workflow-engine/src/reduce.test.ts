import { assert, integer, property } from 'fast-check'
import { expect, test } from 'vitest'
import type { WorkflowDefinition, WorkflowStep } from './definition.js'
import { initialRunState, reduce, retryFailedStep } from './reduce.js'
import type { RunInput, RunState, WorkflowEnvironment } from './reduce.js'

const now = '2026-03-16T12:15:00Z'
const env: WorkflowEnvironment = { now, evaluate: source => source === 'true' ? true : source === 'false' ? false : source }
const step = (id: string, to: string): WorkflowStep =>
  ({ id, type: 'test-steps/continue', name: { en: id }, config: {}, transitions: [{ on: 'done', to }] })
const form = (steps: WorkflowDefinition['steps'], start = 'st_a'): WorkflowDefinition =>
  ({ version: 1, start, steps, trigger: { kind: 'manual' }, settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } } })
function send(definition: WorkflowDefinition, state: RunState, input: RunInput) {
  return reduce(definition, state, input, env)
}

test('enters successive steps with distinct tokens and ignores stale deliveries', () => {
  const definition = form({ st_a: step('st_a', 'st_b'), st_b: step('st_b', '$end') })
  const start = send(definition, initialRunState(), { kind: 'start' })
  expect(start.effects).toEqual([{ kind: 'enterStep', tokenId: 'tok_1', stepId: 'st_a' }])
  const first: RunInput = { kind: 'stepResult', tokenId: 'tok_1', result: { complete: { outcome: 'done', data: { answer: 42 } } } }
  const next = send(definition, start.state, first)
  expect(next.effects).toEqual([{ kind: 'enterStep', tokenId: 'tok_2', stepId: 'st_b' }])
  expect(next.state.history).toEqual([{ tokenId: 'tok_1', stepId: 'st_a', outcome: 'done', data: { answer: 42 }, at: now }])
  expect(send(definition, next.state, first)).toEqual({ state: next.state, effects: [] })
  expect(send(definition, next.state, { kind: 'start' })).toEqual({ state: next.state, effects: [] })
  const end = send(definition, next.state, { ...first, tokenId: 'tok_2' })
  expect(end.effects).toEqual([{ kind: 'endRun', outcome: 'completed' }])
  expect(end.state.tokens).toEqual([])
  expect(send(definition, end.state, first)).toEqual({ state: end.state, effects: [] })
  expect(start.state.history).toEqual([])
})

test('waits once, registers tasks and timers, then cancels on explicit actor input', () => {
  const definition = form({ st_a: step('st_a', '$end') })
  const start = send(definition, initialRunState(), { kind: 'start' })
  const task = { kind: 'task' as const, assignee: { kind: 'submitter' as const }, title: { en: 'Review' },
    allowedDecisions: ['done'], allowDelegate: false }
  const wait: RunInput = { kind: 'stepResult', tokenId: 'tok_1', result: { wait: { tasks: [task],
    timers: [{ name: 'due', at: now }], events: ['submission.updated'] } } }
  const paused = send(definition, start.state, wait)
  expect(paused.effects).toEqual([
    { kind: 'createTasks', tokenId: 'tok_1', tasks: [task] }, { kind: 'scheduleTimer', tokenId: 'tok_1', name: 'due', at: now },
    { kind: 'subscribe', tokenId: 'tok_1', events: ['submission.updated'] },
  ])
  expect(paused.state.tokens[0]?.status).toBe('waiting')
  expect(send(definition, paused.state, wait)).toEqual({ state: paused.state, effects: [] })
  const cancel = { kind: 'cancel', actor: { kind: 'user', id: 'usr_fixture' } } as const
  expect(send({ ...definition, settings: { ...definition.settings, allowCancel: false } }, paused.state, cancel).effects).toEqual([])
  expect(send(definition, paused.state, cancel).effects).toEqual([
    { kind: 'cancelTasks', tokenId: 'tok_1' }, { kind: 'endRun', outcome: 'cancelled' },
  ])
})

test('honors guards, wildcard fallback, declared terminal outcomes and fixed entry limit', () => {
  const a = { ...step('st_a', '$end'), transitions: [
    { on: '*', to: '$end', endOutcome: 'rejected' as const },
    { on: 'done', when: 'false', to: 'st_a' },
    { on: 'done', when: 'true', to: '$end', endOutcome: 'approved' as const },
  ] }
  const definition = { ...form({ st_a: a }), condition: 'true', variables: [{ name: 'ready', value: 'true' }] }
  const started = send(definition, initialRunState(), { kind: 'start' })
  expect(started.state.vars).toEqual({ ready: true })
  expect(send({ ...definition, condition: 'false' }, initialRunState(), { kind: 'start' }).effects).toEqual([])
  const complete = (outcome: string): RunInput => ({ kind: 'stepResult', tokenId: 'tok_1', result: { complete: { outcome } } })
  expect(send(definition, started.state, complete('done')).state.outcome).toBe('approved')
  expect(send(definition, started.state, complete('other')).state.outcome).toBe('rejected')
  const loop = form({ st_a: step('st_a', 'st_a') })
  expect(send(loop, { ...started.state, entries: 500 }, complete('done')).state.failure)
    .toEqual({ code: 'workflow.entry_limit', stepId: 'st_a' })
  const missing = send(form({ st_a: { ...a, transitions: [] } }), started.state, complete('done'))
  expect(missing.effects).toEqual([{ kind: 'failRun', code: 'workflow.no_transition', stepId: 'st_a' }])
  expect(send(form({}), initialRunState(), { kind: 'start' }).state.failure?.code).toBe('workflow.missing_step')
  expect(reduce(definition, initialRunState(), { kind: 'start' }, { now, evaluate: () => { throw new Error('test') } }).state.failure?.code)
    .toBe('workflow.expression_error')
  expect(reduce(definition, started.state, complete('done'), { now, evaluate: () => { throw new Error('test') } }).state.failure?.code)
    .toBe('workflow.expression_error')
})

test('every generated linear run ends with one entry per step and no live token', () => {
  assert(property(integer({ min: 1, max: 45 }), length => {
    const sequence = Array.from({ length }, (_, i) => step('st_' + i, i + 1 === length ? '$end' : 'st_' + (i + 1)))
    const definition = form(Object.fromEntries(sequence.map(value => [value.id, value])), 'st_0')
    let state = send(definition, initialRunState(), { kind: 'start' }).state
    for (let i = 0; i < length; i++) {
      const current = state.tokens[0] ?? expect.unreachable()
      state = send(definition, state, { kind: 'stepResult', tokenId: current.id, result: { complete: { outcome: 'done' } } }).state
    }
    expect(state.outcome).toBe('completed')
    expect(state.tokens).toEqual([])
    expect(state.history).toHaveLength(length)
  }))
})

test('ignores a failed delivery for an older token and records the last failure for the active step', () => {
  const definition = form({ st_a: step('st_a', 'st_b'), st_b: step('st_b', '$end') })
  const start = send(definition, initialRunState(), { kind: 'start' })
  const active = send(definition, start.state, { kind: 'stepResult', tokenId: 'tok_1', result: { complete: { outcome: 'done' } } })
  expect(send(definition, active.state, { kind: 'stepFailed', tokenId: 'tok_1' })).toEqual({ state: active.state, effects: [] })
  const failed = send(definition, active.state, { kind: 'stepFailed', tokenId: 'tok_2' })
  expect(failed.state.failure).toEqual({ code: 'workflow.step_failed', stepId: 'st_b', retryable: true })
  expect(failed.effects).toEqual([{ kind: 'failRun', code: 'workflow.step_failed', stepId: 'st_b' }])
})


test('re-enters only a retryable failed step with a new token and preserves previous outputs', () => {
  const definition = form({ st_a: step('st_a', 'st_b'), st_b: step('st_b', '$end') })
  const start = send(definition, initialRunState(), { kind: 'start' })
  const next = send(definition, start.state, { kind: 'stepResult', tokenId: 'tok_1', result: { complete: { outcome: 'done' } } })
  const failed = send(definition, next.state, { kind: 'stepFailed', tokenId: 'tok_2' })
  expect(retryFailedStep(definition, next.state, now)).toBeUndefined()
  expect(retryFailedStep(definition, { ...failed.state, entries: 500 }, now)).toBeUndefined()
  const resumed = retryFailedStep(definition, failed.state, now) ?? expect.unreachable('Expected a retryable failure')
  expect(resumed.effects).toEqual([{ kind: 'enterStep', stepId: 'st_b', tokenId: 'tok_3' }])
  expect(resumed.state.history).toEqual(next.state.history)
  expect(resumed.state.failure).toBeUndefined()
  expect(send(definition, resumed.state, { kind: 'stepFailed', tokenId: 'tok_2' })).toEqual({ state: resumed.state, effects: [] })
  const timer = send(definition, next.state, { kind: 'stepResult', tokenId: 'tok_2', result: { wait: { timers: [{ at: now, name: 'resume' }] } } })
  const failedTimer = send(definition, timer.state, { kind: 'stepFailed', tokenId: 'tok_2' })
  expect(retryFailedStep(definition, failedTimer.state, now)).toBeUndefined()
})
