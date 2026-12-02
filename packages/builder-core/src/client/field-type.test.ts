import { v } from '@oxog/vld'
import type { EngineRegistry } from '@wrongform/engine'
import { emptySchema } from '@wrongform/schema'
import type { FieldNode, FormSchema } from '@wrongform/schema'
import { expect, test } from 'vitest'
import { apply, resolveNodeVersion } from '../index.js'
import type { NodeRegistry } from '../index.js'
import { planFieldType } from './field-type.js'
import type { BuilderField } from './palette.js'

const field: FieldNode = {
  id: 'nd_01', kind: 'field', type: 'sample/input', typeVersion: 1, key: 'note', label: { en: 'Intake details' },
  props: { maxLength: 24, mask: '##' }, layout: { span: 8 },
}
const text: BuilderField = { id: 'sample/long', version: 1, kind: 'field', label: { en: 'Long text' },
  defaultProps: { rows: 4 }, properties: [{ name: 'maxLength', kind: 'integer', required: false }] }
const registry: NodeRegistry = (type, version) => {
  if (type === 'sample/input') return resolveNodeVersion({
    version: 2, kind: 'field', propsSchema: v.strictObject({ limit: v.number() }),
    migrateProps: (from, props) => {
      const old = v.strictObject({ maxLength: v.number(), mask: v.string() }).parse(props)
      return { limit: old.maxLength / 2 * from }
    },
  }, version)
  if (type === 'sample/long') return { kind: 'field', propsSchema: v.strictObject({
    maxLength: v.number().optional(), rows: v.number(),
  }) }
  if (type === 'sample/number') return { kind: 'field', propsSchema: v.strictObject({}) }
}
const engine: EngineRegistry = { fields: new Map([
  ['sample/input', { exprType: 'string' }], ['sample/long', { exprType: 'string' }], ['sample/number', { exprType: 'number' }],
]), functions: new Map() }

function fixture(...nodes: FieldNode[]): FormSchema {
  return { ...emptySchema('en'), pages: [{ id: 'pg_01', children: nodes.map(node => node.id) }],
    nodes: Object.fromEntries(nodes.map(node => [node.id, node])) }
}

test('preserves accepted common options and calls same-type migrations', () => {
  const form = fixture(field)
  expect(planFieldType(form, field, text, registry, engine)).toEqual({ ops: [
    { kind: 'node.changeType', nodeId: field.id, type: 'sample/long', typeVersion: 1, props: { rows: 4, maxLength: 24 } },
  ] })
  const migration = planFieldType(form, field, { ...text, id: field.type, version: 2, defaultProps: { limit: 1 } }, registry, engine)
  if ('error' in migration) expect.unreachable(migration.error)
  expect(migration.ops).toEqual([{ kind: 'node.changeType', nodeId: field.id, type: field.type, typeVersion: 2, props: { limit: 12 } }])
  const updated = apply(form, migration.ops[0], registry)
  if (!updated.success) expect.unreachable(updated.error.code)
  expect(apply(updated.data.schema, updated.data.inverse[0], registry)).toMatchObject({ success: true, data: { schema: form } })
  expect(registry(field.type, 1)?.propsSchema.safeParse({ mask: '#', maxLength: 'bad' }).success).toBe(false)
  expect(registry(field.type, 3)).toBeUndefined()
})

test('blocks a type change with a real rule conflict and seeds a compatible computed formula', () => {
  const number: BuilderField = { id: 'sample/number', version: 1, kind: 'field', label: { en: 'Number' }, defaultProps: {} }
  const form = fixture(field, { ...field, id: 'nd_02', key: 'reply', logic: { visible: 'note > "a"' } })
  expect(planFieldType(form, field, number, registry, engine)).toEqual({ error: 'references' })
  const computed = { ...number, defaultValueExpression: 'null' }
  expect(planFieldType(fixture(field), field, computed, registry, engine)).toEqual({ ops: [
    { kind: 'node.changeType', nodeId: field.id, type: number.id, typeVersion: 1, props: {} },
    { kind: 'node.set', nodeId: field.id, path: ['logic', 'value'], value: 'null' },
  ] })
})
