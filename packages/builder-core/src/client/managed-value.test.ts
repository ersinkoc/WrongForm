import { v } from '@oxog/vld'
import type { EngineRegistry } from '@wrongform/engine'
import { emptySchema } from '@wrongform/schema'
import type { FieldNode, FormSchema } from '@wrongform/schema'
import { expect, test } from 'vitest'
import { planNodeProperties } from './managed-value.js'

const propsSchema = v.strictObject({ source: v.enum(['expr', 'prefill', 'url']), param: v.string().optional() })
const definition = { kind: 'field' as const, propsSchema, defaultValueExpression: 'null', managedValueExpression(raw: unknown) {
  const props = propsSchema.parse(raw)
  return props.source !== 'expr' && props.param ? `$link.${props.source}.${props.param}` : undefined
} }
const field: FieldNode = { id: 'nd_01', kind: 'field', type: 'sample/value', typeVersion: 1,
  key: 'tag', layout: { span: 12 }, props: { source: 'expr' }, logic: { value: '"saved"' } }
const schema: FormSchema = { ...emptySchema('en'), pages: [{ id: 'pg_01', children: [field.id] }], nodes: { [field.id]: field } }
const registry: EngineRegistry = { fields: new Map([[field.type, { exprType: 'unknown' }]]), functions: new Map() }

test('changes source and managed expression in one reversible operation group', () => {
  const props = { source: 'prefill', param: 'campaign' }
  expect(planNodeProperties(schema, field.id, props, definition, registry)).toEqual({ ops: [
    { kind: 'node.set', nodeId: field.id, path: ['props'], value: props },
    { kind: 'node.set', nodeId: field.id, path: ['logic', 'value'], value: '$link.prefill.campaign' },
  ] })
  const managed = { ...schema, nodes: { [field.id]: { ...field, props, logic: { value: '$link.prefill.campaign' } } } }
  expect(planNodeProperties(managed, field.id, { source: 'expr' }, definition, registry)).toMatchObject({ ops: [
    { kind: 'node.set', path: ['props'], value: { source: 'expr' } },
    { kind: 'node.set', path: ['logic', 'value'], value: 'null' },
  ] })
})
