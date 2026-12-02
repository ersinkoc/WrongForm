import { v } from '@oxog/vld'
import { emptySchema, newId } from '@wrongform/schema'
import type { FormSchema, Node, NodeId } from '@wrongform/schema'
import { apply } from '../ops/apply.js'
import type { NodeRegistry } from '../ops/types.js'
import { packBlockSelection, planBlockInsertion } from './block-insertion.js'
import { copyNodes, pasteNodes } from './clipboard.js'
import { expect, test } from 'vitest'

const registry: NodeRegistry = type => ({ kind: type === 'core-fields/repeat' ? 'repeat' : 'field', propsSchema: v.record(v.unknown()), expressionProps: ['formula'] })

function node(id: NodeId, key: string): Extract<Node, { kind: 'field' }> {
  return { id, key, kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 6 } }
}

test('packs relative repeat expressions and used variables, then inserts the block as a fresh linked instance', () => {
  const base = emptySchema('en')
  const [page] = base.pages
  if (!page) throw new Error('Missing fixture page')
  const cost = node('nd_02', 'cost')
  const reason = { ...node('nd_03', 'reason'), logic: { visible: '$item.cost > $var.limit' }, props: { formula: '$item.cost + $var.addition' } }
  const schema: FormSchema = { ...base, pages: [{ ...page, children: ['nd_01'] }], variables: [
    { name: 'limit', value: '$var.threshold' }, { name: 'threshold', value: '5' }, { name: 'addition', value: '1' }, { name: 'unused', value: '0' },
  ], nodes: { nd_01: { id: 'nd_01', kind: 'repeat', type: 'core-fields/repeat', typeVersion: 1, key: 'rows', children: [cost.id, reason.id], props: {}, layout: { span: 12 } },
    [cost.id]: cost, [reason.id]: reason,
  } }
  const packed = packBlockSelection(schema, [cost.id, reason.id], registry)
  if (!packed.success) return expect.unreachable('The selection did not become a reusable block')
  expect(packed.data).toMatchObject({ rootIds: [cost.id, reason.id], variables: schema.variables.slice(0, 3), nodes: {
    [reason.id]: { logic: { visible: 'cost > $var.limit' }, props: { formula: 'cost + $var.addition' } },
  } })
  const block = { id: newId('blk'), version: 3, source: 'tenant' as const, label: { en: 'Expenses' }, fragment: packed.data }
  const plan = planBlockInsertion(schema, block, { node: 'nd_01' }, 2, registry)
  if (!plan.success) return expect.unreachable('The block could not be inserted')
  expect(plan.data.keyRenames).toMatchObject([{ from: 'cost', to: 'cost_2' }, { from: 'reason', to: 'reason_2' }])
  const copy = plan.data.ops.flatMap(op => op.kind === 'node.insert' ? [op.node] : [])
  expect(copy[0]?.blockRef?.link?.instanceId).toMatch(/^bki_[0-9A-HJKMNP-TV-Z]{26}$/u)
  expect(copy[1]).toMatchObject({ key: 'reason_2', logic: { visible: '$item.cost_2 > $var.limit_2' }, props: { formula: '$item.cost_2 + $var.addition_2' }, blockRef: {
    blockId: block.id, version: 3, detached: false, link: { instanceId: copy[0]?.blockRef?.link?.instanceId, sourceNodeId: reason.id },
  } })
  let inserted = schema
  for (const op of plan.data.ops) {
    const result = apply(inserted, op, registry)
    if (!result.success) return expect.unreachable(`Insertion rejected with ${result.error.code}`)
    inserted = result.data.schema
  }
  expect(inserted.variables).toContainEqual({ name: 'limit_2', value: '$var.threshold_2' })
  expect(packBlockSelection(inserted, copy.map(field => field.id), registry, block.id)).toMatchObject({
    success: true, data: { rootIds: [cost.id, reason.id] },
  })
  const clipboard = pasteNodes(inserted, copyNodes(inserted, copy.map(field => field.id)), { page: page.id }, 1, registry)
  expect(clipboard.success).toBe(true)
  if (clipboard.success) expect(clipboard.data.every(op => op.kind !== 'node.insert' || op.node.blockRef === undefined)).toBe(true)
})

test('links every descendant and leaves plugin block copies independent', () => {
  const base = emptySchema('en')
  const [page] = base.pages
  if (!page) throw new Error('Missing fixture page')
  const child = node('nd_02', 'answer')
  const root: Node = { id: 'nd_01', kind: 'repeat', type: 'core-fields/repeat', typeVersion: 1, key: 'rows', children: [child.id], props: {}, layout: { span: 12 } }
  const fragment = { rootIds: [root.id], nodes: { [root.id]: root, [child.id]: child } }
  const shared = { label: { en: 'Answers' }, fragment }
  const plugin = planBlockInsertion(base, { ...shared, source: 'plugin', id: 'demo/answers' }, { page: page.id }, 0, registry)
  expect(plugin.data?.ops[0]).toMatchObject({ kind: 'node.insert', node: { kind: 'repeat' } })
  const insert = plugin.data?.ops[0]
  if (insert?.kind !== 'node.insert') return expect.unreachable('Missing insertion')
  expect([insert.node, ...insert.descendants].every(field => field.blockRef === undefined)).toBe(true)
  const tenant = planBlockInsertion(base, { ...shared, source: 'tenant', id: newId('blk'), version: 1 }, { page: page.id }, 0, registry)
  const linked = tenant.data?.ops[0]
  if (linked?.kind !== 'node.insert') return expect.unreachable('Missing linked insertion')
  expect(linked.node.blockRef?.link?.sourceNodeId).toBe(root.id)
  expect(linked.descendants[0]?.blockRef?.link).toEqual({ instanceId: linked.node.blockRef?.link?.instanceId, sourceNodeId: child.id })
})
