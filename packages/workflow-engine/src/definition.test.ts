import { assert, property, stringMatching } from 'fast-check'
import { expect, test } from 'vitest'
import { workflowDefinitionSchema } from './definition.js'

const base = {
  version: 1,
  trigger: { kind: 'manual' },
  start: 'st_start',
  steps: {
    st_start: {
      id: 'st_start', type: 'workflow-core-steps/approval', name: { en: 'Approve', tr: 'Onayla' },
      config: { assignees: [{ kind: 'role', roleKey: 'reviewer', mode: 'shared' }] },
      transitions: [{ on: 'approved', to: '$end', endOutcome: 'approved' }, { on: '*', to: '$end' }],
      position: { x: 120, y: -7.5 },
    },
  },
  settings: { allowCancel: true, tracking: { enabled: true, showSteps: 'public' }, endStatus: { approved: 'closed' } },
}

test('reads multilingual definitions and keeps plugin configuration JSON', () => {
  expect(workflowDefinitionSchema.parse(base)).toEqual(base)
  const trigger = { kind: 'partner-hooks/event', config: { topics: ['meeting.confirmed'], hidden: false } }
  expect(workflowDefinitionSchema.parse({ ...base, trigger }).trigger).toEqual(trigger)
})

test.each([
  { version: 2 },
  { start: '$end' },
  { trigger: { kind: 'unknown' } },
  { trigger: { kind: 'manual', config: {} } },
  { trigger: { kind: 'partner-hooks/event', config: () => undefined } },
  { settings: { ...base.settings, tracking: { enabled: true, showSteps: 'internal' } } },
  { settings: { ...base.settings, endStatus: { failed: 'closed' } } },
  { variables: [{ name: 'not valid', value: '$submission.number' }] },
  { steps: { st_start: { ...base.steps.st_start, transitions: [{ on: 'done', to: 'missing_prefix' }] } } },
  { steps: { st_start: { ...base.steps.st_start, position: { x: Infinity, y: 1 } } } },
  { steps: { st_start: { ...base.steps.st_start, config: { invalid: undefined } } } },
])('rejects invalid persisted fields', patch => {
  expect(workflowDefinitionSchema.safeParse({ ...base, ...patch }).success).toBe(false)
})

test('round-trips legal step identifiers and trigger variants across runtimes', () => {
  assert(property(stringMatching(/^st_[A-Za-z0-9_]{1,32}$/u), id => {
    const input = {
      ...base, start: id, trigger: { kind: 'submission.status_changed', to: ['closed'] },
      steps: { [id]: { ...base.steps.st_start, id } },
    }
    expect(workflowDefinitionSchema.parse(JSON.parse(JSON.stringify(input)))).toEqual(input)
  }))
  const trigger = { kind: 'submission.created' }
  expect(workflowDefinitionSchema.parse({ ...base, trigger }).trigger).toEqual(trigger)
})
