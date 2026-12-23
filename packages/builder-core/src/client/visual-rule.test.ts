import { standardFunctions } from '@wrongform/engine'
import type { EngineFieldDefinition } from '@wrongform/engine'
import { emptySchema } from '@wrongform/schema'
import type { FormSchema, NodeType } from '@wrongform/schema'
import { expect, test } from 'vitest'
import { apply } from '../ops/apply.js'
import { fieldRuleOp, printVisualRule, readRuleConstant, readVisualRule, ruleFields, ruleStorageValue, validateFieldRule } from './visual-rule.js'
import type { VisualRule } from './visual-rule.js'

test.each<VisualRule>([
  { field: 'priority', operator: '>=', value: -2.5 },
  { field: 'priority', operator: '>=', value: -1e-9 },
  { field: 'priority', operator: '<', value: 0 },
  { field: 'contact', operator: '==', value: 'Ada "quoted"\n\\' },
  { field: 'confirmed', operator: '!=', value: true },
  { field: 'contact_methods', operator: 'in', value: 'email' },
  { field: 'contact_methods', operator: 'not in', value: 'phone' },
  { field: 'contact', operator: 'isFilled' },
  { field: 'contact', operator: 'isEmpty' },
])('round-trips the visual condition $operator with typed values', rule => {
  expect(readVisualRule(printVisualRule(rule))).toEqual(rule)
})

test('preserves the source when it cannot be edited as a single visual condition', () => {
  for (const expression of ['contact == "A" and priority > 1', 'contact == name', '$item.contact == "A"', 'not isFilled(contact)', 'a ==']) {
    expect(readVisualRule(expression)).toBeUndefined()
  }
})

test('offers fields in the root scope and rejects circular visibility and incompatible values', () => {
  const base = emptySchema('en')
  const type = 'core-fields/text'
  const field = (id: `nd_${string}`, key: string, logic = {}) => ({ id, key, kind: 'field', type, typeVersion: 1, props: {}, layout: { span: 12 }, logic }) as const
  const schema: FormSchema = {
    ...base,
    pages: [{ id: 'pg_01', children: ['nd_01', 'nd_03'] }],
    nodes: {
      nd_01: field('nd_01', 'contact'),
      nd_02: field('nd_02', 'details', { visible: 'isFilled(contact)' }),
      nd_03: { id: 'nd_03', kind: 'section', type: 'core-fields/section', typeVersion: 1,
        props: {}, layout: { span: 12 }, children: ['nd_02'] },
    },
  }
  const registry = {
    fields: new Map([[type, { exprType: 'string' as const }], ['core-fields/section', { exprType: 'record' as const }]]),
    functions: new Map(standardFunctions.map(fn => [fn.name, fn])),
  }
  expect(ruleFields(schema, 'nd_01', registry)?.map(field => field.node.id)).toEqual(['nd_02'])
  expect(ruleFields(schema, undefined, registry)?.map(field => field.node.id)).toEqual(['nd_01', 'nd_02'])
  expect(validateFieldRule(schema, 'nd_01', 'visible', 'isFilled(details)', registry)).toBe('cycle')
  expect(validateFieldRule(schema, 'nd_01', 'printHidden', 'isFilled(details)', registry)).toBeNull()
  expect(validateFieldRule(schema, 'nd_01', 'printHidden', 'missing_key == 1', registry)).toBe('invalid')
  expect(validateFieldRule(schema, 'nd_01', 'printHidden', '1 + 2', registry)).toBe('invalid')
  expect(fieldRuleOp('nd_01', 'printHidden', true)).toEqual({ kind: 'node.set', nodeId: 'nd_01', path: ['print', 'hidden'], value: true })
  expect(fieldRuleOp('nd_01', 'visible', true)).toEqual({ kind: 'node.set', nodeId: 'nd_01', path: ['logic', 'visible'], value: 'true' })
  expect(validateFieldRule(schema, 'nd_02', 'visible', 'contact > 3', registry)).toBe('invalid')
  expect(validateFieldRule(schema, 'nd_02', 'visible', 'contact == "Ada"', registry)).toBeNull()
  expect(validateFieldRule(schema, 'nd_02', 'visible', 'isEmpty(contact)', registry)).toBeNull()
  expect(validateFieldRule(schema, 'nd_02', 'required', 'isFilled(contact)', registry)).toBeNull()
  expect(validateFieldRule(schema, 'nd_02', 'enabled', 'contact == "Ada"', registry)).toBeNull()
  expect(validateFieldRule(schema, 'nd_02', 'enabled', 'details == "Ada"', registry)).toBe('cycle')
  expect(validateFieldRule(schema, 'nd_02', 'readonly', 'contact > 3', registry)).toBe('invalid')
  expect(validateFieldRule(schema, 'nd_02', 'readonly', 'contact == "Ada"', registry)).toBeNull()
  expect(apply(schema, { kind: 'node.set', nodeId: 'nd_02', path: ['logic', 'visible'], value: ruleStorageValue('visible', false) }))
    .toMatchObject({ success: true, data: { schema: { nodes: { nd_02: { logic: { visible: 'false' } } } } } })
  expect(ruleStorageValue('enabled', true)).toBe('true')
  expect(ruleStorageValue('required', false)).toBe(false)
  expect(ruleStorageValue('readonly', true)).toBe(true)
  expect(readRuleConstant(' ( false ) ')).toBe(false)
  expect(readRuleConstant('contact == "Ada"')).toBeUndefined()
})

test('offers stored static options only for closed single-choice references', () => {
  const options = [{ value: 'feature', label: { en: 'Feature', tr: 'Özellik' } }]
  const node = (id: `nd_${string}`, props: Record<string, unknown>, type: NodeType = 'test/choice') => ({
    id, key: `f_${id}`, kind: 'field', type, typeVersion: 1, props, layout: { span: 12 },
  }) as const
  const schema: FormSchema = {
    ...emptySchema('en'),
    pages: [{ id: 'pg_01', children: ['nd_01', 'nd_02', 'nd_03', 'nd_04', 'nd_05', 'nd_06'] }],
    nodes: {
      nd_01: node('nd_01', {}),
      nd_02: node('nd_02', { options, optionsSource: { kind: 'static' } }),
      nd_03: node('nd_03', { options, optionsSource: { kind: 'dataSource', id: 'test/categories', params: {} } }),
      nd_04: node('nd_04', { options, allowOther: true }),
      nd_05: node('nd_05', { options: [...options, ...options] }),
      nd_06: node('nd_06', { options }, 'test/multiple'),
    },
  }
  const registry = { fields: new Map<string, EngineFieldDefinition>([
    ['test/choice', { exprType: 'string' }], ['test/multiple', { exprType: { kind: 'list', item: 'string' } }],
  ]), functions: new Map() }
  expect(ruleFields(schema, 'nd_01', registry)?.map(({ type, options }) => [type, options])).toEqual([
    ['string', options], ['string', undefined], ['string', undefined], ['string', undefined], ['list', options],
  ])
  expect(validateFieldRule(schema, 'nd_01', 'visible', '"feature" in f_nd_06', registry)).toBeNull()
})
