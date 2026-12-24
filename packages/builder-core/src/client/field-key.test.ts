import { v } from '@oxog/vld'
import { emptySchema } from '@wrongform/schema'
import type { FieldNode, FormSchema, Node, NodeId } from '@wrongform/schema'
import type { EngineRegistry } from '@wrongform/engine'
import { expect, test } from 'vitest'
import { apply } from '../index.js'
import type { NodeRegistry, Op } from '../index.js'
import { planFieldKey } from './field-key.js'

const engine: EngineRegistry = {
  fields: new Map([
    ['test/input', { exprType: 'number', expressions: { min: 'number' } }],
    ['test/repeat', { kind: 'repeat', exprType: 'record' }],
  ]), functions: new Map(),
}

function field(id: NodeId, key: string, extra?: Partial<FieldNode>): FieldNode {
  return { id, key, kind: 'field', type: 'test/input', typeVersion: 1, props: {}, layout: { span: 12 }, ...extra }
}

function repeat(id: NodeId, key: string, children: NodeId[]): Node {
  return { id, key, kind: 'repeat', children, type: 'test/repeat', typeVersion: 1, props: {}, layout: { span: 12 } }
}

function fixture(nodes: Node[], children: NodeId[]): FormSchema {
  return { ...emptySchema('en'), pages: [{ id: 'pg_01', children }], nodes: Object.fromEntries(nodes.map(node => [node.id, node])) }
}

test('renames references inside rules of list items', () => {
  const qty = field('nd_01', 'qty')
  const rows = field('nd_02', 'rows', { type: 'test/rows', props: { rows: [{ value: 'a' }, { value: 'b', visible: 'qty > 1' }] } })
  const registry: EngineRegistry = { ...engine, fields: new Map(engine.fields)
    .set('test/rows', { exprType: 'record', expressions: { 'rows.*.visible': 'boolean' } }) }
  const result = planFieldKey(fixture([qty, rows], [qty.id, rows.id]), qty.id, 'qty', 'quantity', registry)
  if ('error' in result) expect.unreachable(result.error)
  expect(result.ops).toContainEqual({ kind: 'node.set', nodeId: rows.id, path: ['props'],
    value: { rows: [{ value: 'a' }, { value: 'b', visible: 'quantity > 1' }] } })
})

test('renames a root key and its compiled expressions in one reversible group', () => {
  const qty = field('nd_01', 'qty')
  const price = field('nd_02', 'price', { props: { min: 'qty' }, logic: { visible: 'qty > 0' },
    validations: [{ id: 'test/rule', when: 'qty > 3' }], label: { en: 'Price for {{qty}}' } })
  const original = { ...fixture([qty, price], [qty.id, price.id]), variables: [{ name: 'estimate', value: 'qty * 2' }] }
  const result = planFieldKey(original, qty.id, 'qty', 'quantity', engine)
  if ('error' in result) expect.unreachable(result.error)
  const registry: NodeRegistry = () => ({ kind: 'field', propsSchema: v.object({ min: v.string().optional() }) })
  const inverse: Op[] = []
  let edited: FormSchema = original
  for (const op of result.ops) {
    const change = apply(edited, op, registry)
    if (!change.success) expect.unreachable(change.error.code)
    edited = change.data.schema
    inverse.unshift(...change.data.inverse)
  }
  expect(edited.nodes[qty.id]).toMatchObject({ key: 'quantity' })
  expect(edited.nodes[price.id]).toMatchObject({ props: { min: 'quantity' }, logic: { visible: 'quantity > 0' },
    validations: [{ id: 'test/rule', when: 'quantity > 3' }], label: { en: 'Price for {{quantity}}' } })
  expect(edited.variables).toEqual([{ name: 'estimate', value: 'quantity * 2' }])
  for (const op of inverse) {
    const change = apply(edited, op, registry)
    if (!change.success) expect.unreachable(change.error.code)
    edited = change.data.schema
  }
  expect(edited).toEqual(original)
})

test('preserves independent repeat contexts and rejects occupied or stale keys', () => {
  const first = repeat('nd_01', 'group_a', ['nd_02', 'nd_03'])
  const second = repeat('nd_04', 'group_b', ['nd_05', 'nd_06'])
  const schema = fixture([
    first, field('nd_02', 'amount'), field('nd_03', 'note', { logic: { visible: '$item.amount > 0' } }),
    second, field('nd_05', 'amount'), field('nd_06', 'note', { logic: { visible: '$item.amount > 0' } }),
  ], [first.id, second.id])
  expect(planFieldKey(schema, 'nd_02', 'amount', 'note', engine)).toEqual({ error: 'duplicate' })
  expect(planFieldKey(schema, 'nd_02', 'amount', 'Bad name', engine)).toEqual({ error: 'invalid' })
  expect(planFieldKey(schema, 'nd_02', 'changed', 'total', engine)).toEqual({ error: 'conflict' })
  expect(planFieldKey(schema, 'nd_02', 'amount', 'total', engine)).toEqual({ ops: [
    { kind: 'node.set', nodeId: 'nd_02', path: ['key'], value: 'total' },
    { kind: 'node.set', nodeId: 'nd_03', path: ['logic'], value: { visible: '$item.total > 0' } },
  ] })
})

test('renames a key inside a print condition', () => {
  const kind = field('nd_01', 'kind')
  const tax = field('nd_02', 'tax_no', { print: { hidden: 'kind == 1', keepTogether: true } })
  const result = planFieldKey(fixture([kind, tax], [kind.id, tax.id]), kind.id, 'kind', 'applicant', engine)
  if ('error' in result) expect.unreachable(result.error)
  expect(result.ops).toContainEqual({ kind: 'node.set', nodeId: tax.id, path: ['print'], value: { hidden: 'applicant == 1', keepTogether: true } })
})
