import { v } from '@oxog/vld'
import type { EngineRegistry } from '@wrongform/engine'
import { emptySchema } from '@wrongform/schema'
import type { FieldNode, ValidationRef } from '@wrongform/schema'
import { expect, test } from 'vitest'
import { parseBuilderValidator, validValidatorCondition, validatorsForField } from './validators.js'

test('reads scalar parameters from catalog and filters by the active field and validator registrations', () => {
  const paramsSchema = v.strictObject({ length: v.number().int().min(0) })
  const text = parseBuilderValidator({ id: 'core-validators/min-length', kind: 'local', paramsSchema: paramsSchema.toJSONSchema() })
    ?? expect.unreachable()
  expect(text.properties).toEqual([expect.objectContaining({ name: 'length', kind: 'integer', minimum: 0, required: true })])
  expect(parseBuilderValidator({ id: 'remote/check', kind: 'remote', paramsSchema: {} })).toBeUndefined()
  const registry: EngineRegistry = {
    fields: new Map([['sample/answer', { exprType: props => props.numeric ? 'number' : 'string', version: 1 }]]),
    functions: new Map(),
    validators: new Map([['core-validators/min-length', { paramsSchema, appliesTo: ['string'], validate: () => null }]]),
  }
  const node: FieldNode = { id: 'nd_01', kind: 'field', type: 'sample/answer', typeVersion: 1, key: 'name', props: {}, layout: { span: 12 } }
  const inactive = { id: 'core-validators/max-length' as const, properties: text.properties }
  expect(validatorsForField(node, [text, inactive], registry)).toEqual([{ ...text, paramsSchema }])
  expect(validatorsForField({ ...node, props: { numeric: true } }, [text], registry)).toEqual([])
  expect(validatorsForField({ ...node, typeVersion: 2 }, [text], registry)).toEqual([])
})

test('checks the edited condition in the form scope without blocking on other rules', () => {
  const field: FieldNode = { id: 'nd_01', kind: 'field', type: 'sample/input', typeVersion: 1, key: 'name', props: {}, layout: { span: 12 } }
  const count: FieldNode = { ...field, id: 'nd_02', key: 'count', type: 'sample/count' }
  const schema = {
    ...emptySchema('en'), pages: [{ id: 'pg_01' as const, children: [field.id, count.id] }],
    nodes: { [field.id]: field, [count.id]: count },
  }
  const registry: EngineRegistry = { fields: new Map([
    ['sample/input', { exprType: 'string' }], ['sample/count', { exprType: 'number' }],
  ]), functions: new Map() }
  const rules = (when?: string): ValidationRef[] => [
    { id: 'core-validators/pattern', params: { pattern: '[' } },
    { id: 'core-validators/min-length', params: { length: 5 }, ...(when !== undefined && { when }) },
  ]
  expect(validValidatorCondition(schema, field.id, rules('count >= 2'), 1, registry)).toBe(true)
  expect(validValidatorCondition(schema, field.id, rules(), 1, registry)).toBe(true)
  expect(validValidatorCondition(schema, field.id, rules('count'), 1, registry)).toBe(false)
  expect(validValidatorCondition(schema, field.id, rules('missing'), 1, registry)).toBe(false)
  expect(validValidatorCondition(schema, field.id, rules('count >'), 1, registry)).toBe(false)
})
