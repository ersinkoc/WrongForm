import { v } from '@oxog/vld'
import type { EngineRegistry } from '@wrongform/engine'
import type { FieldNode } from '@wrongform/schema'
import { expect, test } from 'vitest'
import { parseBuilderValidator, validatorsForField } from './validators.js'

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
