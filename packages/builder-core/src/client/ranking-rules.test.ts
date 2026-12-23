import { standardFunctions } from '@wrongform/engine'
import type { EngineFieldDefinition } from '@wrongform/engine'
import { emptySchema } from '@wrongform/schema'
import type { FormSchema } from '@wrongform/schema'
import { expect, test } from 'vitest'
import { ruleReferences } from './rule-references.js'
import { ruleFields, validateFieldRule } from './visual-rule.js'

test('offers a ranking in conditions and accepts a rule about the top choice', () => {
  const base = emptySchema('en')
  const field = { kind: 'field', typeVersion: 1, layout: { span: 12 }, props: {} } as const
  const options = [{ value: 'speed', label: { en: 'Speed' } }, { value: 'price', label: { en: 'Price' } }]
  const schema: FormSchema = { ...base, pages: [{ id: 'pg_01', children: ['nd_01', 'nd_02'] }], nodes: {
    nd_01: { ...field, id: 'nd_01', type: 'core-fields/ranking', key: 'priority', label: { en: 'Priorities' }, props: { options } },
    nd_02: { ...field, id: 'nd_02', type: 'core-fields/text', key: 'reason' },
  } }
  const registry = {
    fields: new Map<string, EngineFieldDefinition>([
      ['core-fields/ranking', { exprType: { kind: 'list', item: 'string' } }], ['core-fields/text', { exprType: 'string' }],
    ]),
    functions: new Map(standardFunctions.map(fn => [fn.name, fn])),
  }
  expect(ruleReferences(schema, 'nd_02', registry)).toContainEqual({ kind: 'field', name: 'priority', nodeId: 'nd_01', label: { en: 'Priorities' } })
  expect(ruleFields(schema, 'nd_02', registry)).toMatchObject([{ node: { id: 'nd_01' }, type: 'list', options }])
  expect(validateFieldRule(schema, 'nd_02', 'visible', 'first(priority) == "speed"', registry)).toBeNull()
  expect(validateFieldRule(schema, 'nd_02', 'visible', 'first(priority) > 3', registry)).toBe('invalid')
})
