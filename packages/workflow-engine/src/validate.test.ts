import { assert, integer, property } from 'fast-check'
import { expect, test } from 'vitest'
import type { WorkflowDefinition, WorkflowStep } from './definition.js'
import { validateWorkflowDefinition } from './validate.js'
import type { WorkflowValidationCatalog } from './validate.js'

const settings = { allowCancel: true, tracking: { enabled: false, showSteps: 'none' as const } }
const step = (id: string, to: string, type: WorkflowStep['type'] = 'test-steps/continue'): WorkflowStep =>
  ({ id, name: { en: id }, type, config: {}, transitions: [{ on: 'done', to }] })
const form = (steps: WorkflowDefinition['steps'], start = 'st_a'): WorkflowDefinition =>
  ({ version: 1, start, steps, trigger: { kind: 'manual' }, settings })
const registry: WorkflowValidationCatalog = {
  step(input) {
    switch (input.type) {
      case 'test-steps/continue': return { outcomes: ['done'], canWait: false }
      case 'test-steps/pause': return { outcomes: ['done'], canWait: true }
      case 'test-steps/parallel': return { outcomes: [], canWait: false, parallel: ['st_a', 'st_b'] }
      case 'test-steps/join': return { outcomes: ['done'], canWait: false, join: ['st_a', 'st_b'] }
      case 'test-steps/invalid-join': return { outcomes: ['done'], canWait: false, join: ['st_a', 'st_c'] }
    }
  },
}
function codes(definition: unknown, catalog = registry) {
  const result = validateWorkflowDefinition(definition, catalog)
  return result.success ? [] : result.error.map(({ code }) => code)
}

test('rejects invalid shapes before looking up plugin contributions', () => {
  const result = validateWorkflowDefinition({ version: 2 }, { step: () => expect.unreachable() })
  expect(result.success).toBe(false)
  if (!result.success) expect(result.error).toContainEqual({ code: 'workflow.invalid_definition', path: ['version'] })
})

test('accepts linear chains and a cycle with a waiting step', () => {
  assert(property(integer({ min: 1, max: 30 }), length => {
    const entries = Array.from({ length }, (_, i) => step('st_' + i, i + 1 === length ? '$end' : 'st_' + (i + 1)))
    expect(codes(form(Object.fromEntries(entries.map(value => [value.id, value])), 'st_0'))).toEqual([])
  }))
  expect(codes(form({ st_a: step('st_a', 'st_b'), st_b: step('st_b', 'st_a', 'test-steps/pause') }))).toEqual([])
})

test('checks targets, step identities, reachable steps, known types and outcomes', () => {
  const invalid = form({
    st_a: { ...step('st_a', 'st_missing'), transitions: [{ on: 'unknown', to: 'st_missing', endOutcome: 'approved' }] },
    st_b: step('st_mismatch', '$end', 'test-steps/missing'),
  })
  expect(codes(invalid)).toEqual([
    'workflow.unknown_outcome', 'workflow.missing_step', 'workflow.invalid_end_outcome',
    'workflow.unhandled_outcome', 'workflow.step_id_mismatch', 'workflow.unknown_step_type', 'workflow.unreachable_step',
  ])
  expect(codes(form({}, 'st_nowhere'))).toEqual(['workflow.missing_start'])
  expect(codes(form({ st_a: { ...step('st_a', '$end'), transitions: [{ on: '*', to: '$end' }] } }))).toEqual([])
})

test('detects an automatic subcycle even when the reachable graph also contains a waiting step', () => {
  const a = step('st_a', 'st_b')
  expect(codes(form({
    st_a: { ...a, transitions: [...a.transitions, { on: '*', to: 'st_wait' }] },
    st_b: step('st_b', 'st_a'), st_wait: step('st_wait', 'st_a', 'test-steps/pause'),
  }))).toEqual(['workflow.automatic_cycle'])
})

test('matches joins to their fork and requires a path from each branch', () => {
  const fork = { ...step('st_fork', '$end', 'test-steps/parallel'), transitions: [] }
  const both = { st_fork: fork, st_a: step('st_a', 'st_join'), st_b: step('st_b', 'st_join'), st_join: step('st_join', '$end', 'test-steps/join') }
  expect(codes(form(both, fork.id))).toEqual([])
  expect(codes(form({ ...both, st_join: step('st_join', '$end', 'test-steps/invalid-join') }, fork.id))).toContain('workflow.invalid_join')
  expect(codes(form({ ...both, st_b: step('st_b', '$end') }, fork.id))).toContain('workflow.invalid_join')
  expect(codes(form({ st_fork: fork, st_a: step('st_a', '$end') }, fork.id))).toContain('workflow.invalid_parallel')
})

test('reports duplicated variables and delegates expression and plugin validation with field paths', () => {
  const a = { ...step('st_a', '$end'), transitions: [{ on: 'done', to: '$end', when: '3' }] }
  const definition = { ...form({ st_a: a }), condition: '"yes"', variables: [{ name: 'data', value: '1' }, { name: 'data', value: '2' }] }
  const result = validateWorkflowDefinition(definition, {
    step: () => ({ outcomes: ['done'], canWait: false, issues: [{ code: 'vendor.bad_setting', path: ['mode'] }] }),
    expression(_source, { expected }) { return expected === 'boolean' ? [{ code: 'expr.expected_boolean', path: [] }] : [] },
  })
  expect(result.success).toBe(false)
  if (!result.success) expect(result.error).toEqual([
    { code: 'expr.expected_boolean', path: ['condition'] },
    { code: 'workflow.duplicate_variable', path: ['variables', 1, 'name'] },
    { code: 'vendor.bad_setting', path: ['steps', 'st_a', 'config', 'mode'] },
    { code: 'expr.expected_boolean', path: ['steps', 'st_a', 'transitions', 0, 'when'] },
  ])
})
