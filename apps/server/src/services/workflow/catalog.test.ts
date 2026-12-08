import { v } from '@oxog/vld'
import { emptySchema, newId } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { workflowPalette } from './catalog.js'

test('projects valid tenant step defaults and only form field labels', () => {
  const draft = emptySchema('en')
  const fieldId = newId('nd')
  const initialPage = draft.pages[0] ?? expect.unreachable()
  const form = { ...draft, pages: [{ ...initialPage, children: [fieldId] }],
    nodes: { [fieldId]: { id: fieldId, key: 'amount', kind: 'field', type: 'core-fields/number', typeVersion: 1,
      props: {}, label: { en: 'Amount' }, layout: { span: 12 }, sensitive: true } } }
  const base = { label: { en: 'Set status' }, icon: 'flag', category: 'automatic', configSchema: v.strictObject({ status: v.string().min(1) }),
    async enter() { return { complete: { outcome: 'done' } } } }
  expect(workflowPalette([
    { ...base, fullName: 'workflow-core-steps/set-status', defaultConfig: { status: 'new' } },
    { ...base, fullName: 'workflow-core-steps/wrong', defaultConfig: { status: 123 } },
    { ...base, fullName: 'invalid-name', defaultConfig: { status: 'new' } },
  ], form)).toEqual({
    steps: [{ type: 'workflow-core-steps/set-status', label: { en: 'Set status' }, icon: 'flag', category: 'automatic', defaultConfig: { status: 'new' } }],
    fields: [{ key: 'amount', label: { en: 'Amount' } }],
    summaryFields: [],
    statuses: draft.settings.statuses.map(({ key, label }) => ({ key, label })),
  })
})


test('offers only typed field labels and active WFX references for transition conditions', () => {
  const draft = emptySchema('en')
  const fieldId = newId('nd')
  const page = draft.pages[0] ?? expect.unreachable()
  const form = { ...draft, pages: [{ ...page, children: [fieldId] }],
    nodes: { [fieldId]: { id: fieldId, key: 'amount', kind: 'field', type: 'core-fields/number', typeVersion: 1,
      props: { prefix: 'Internal content' }, label: { en: 'Amount' }, layout: { span: 12 } } } }
  const catalogue = workflowPalette([], form, {
    fields: new Map([['core-fields/number', { exprType: 'number' }]]),
    functions: new Map([['isFilled', { params: [{ type: 'unknown' }], returns: 'boolean' }]]),
  })
  expect(catalogue.conditionFields).toEqual([{ node: { key: 'amount', label: { en: 'Amount' } }, type: 'number' }])
  expect(catalogue.conditionReferences).toEqual([
    { kind: 'field', name: 'amount', nodeId: fieldId, label: { en: 'Amount' } },
    { kind: 'function', name: 'isFilled', signature: '(unknown) → boolean', takesArguments: true },
  ])
})
