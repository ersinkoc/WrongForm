import { standardFunctions } from '@wrongform/engine'
import type { EngineFieldDefinition, ExprFunctionDef, ExprFunctionSignature } from '@wrongform/engine'
import { expect, test } from 'vitest'
import { draft, field } from '../ops/fixtures/draft.js'
import { ruleReferences } from './rule-references.js'

test('offers form scope keys, installed functions and known form contexts', () => {
  const form = draft()
  const page = form.pages[0] ?? expect.unreachable()
  form.pages[0] = { ...page, children: [...page.children, 'nd_07', 'nd_09'] }
  form.nodes.nd_07 = { kind: 'repeat', id: 'nd_07', key: 'items', type: 'sample/repeat', typeVersion: 1,
    children: ['nd_08'], layout: { span: 12 }, props: {} }
  form.nodes.nd_08 = field('nd_08')
  form.nodes.nd_09 = { ...field('nd_09'), typeVersion: 2 }
  form.variables.push({ name: 'priority', value: '1' })
  const fields = new Map<string, EngineFieldDefinition>([
    ['core-fields/text', { exprType: 'string', version: 1 }],
    ['sample/repeat', { exprType: { kind: 'list', item: 'record' }, version: 1 }],
  ])
  const functions = new Map<string, ExprFunctionDef | ExprFunctionSignature>(
    standardFunctions.filter(item => item.name === 'isFilled').map(item => [item.name, item]),
  )
  functions.set('always', { params: [], returns: 'boolean' })
  const proposals = ruleReferences(form, 'nd_01', { fields, functions })
  expect(proposals.filter(item => item.kind === 'field').map(({ name, nodeId }) => [name, nodeId]))
    .toEqual([['nd_02', 'nd_02'], ['nd_03', 'nd_03'], ['items', 'nd_07'], ['nd_06', 'nd_06']])
  expect(proposals.filter(item => item.kind === 'function')).toEqual([
    { kind: 'function', name: 'always', signature: '() → boolean', takesArguments: false },
    expect.objectContaining({ name: 'isFilled', signature: expect.stringContaining('→ boolean'), takesArguments: true }),
  ])
  expect(proposals).toContainEqual({ kind: 'context', name: '$var.priority' })
  expect(proposals).toContainEqual({ kind: 'context', name: '$form.locale' })
})
