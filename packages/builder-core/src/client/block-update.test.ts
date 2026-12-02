import type { EngineRegistry } from '@wrongform/engine'
import { v } from '@oxog/vld'
import { emptySchema, newId } from '@wrongform/schema'
import type { FieldNode, FormSchema, Node, NodeId } from '@wrongform/schema'
import { expect, test } from 'vitest'
import { apply } from '../ops/apply.js'
import { transformTx } from '../ops/transform.js'
import type { NodeRegistry, Op } from '../ops/types.js'
import { transaction } from '../ops/fixtures/draft.js'
import type { BlockCatalogEntry } from './block-insertion.js'
import { planBlockUpdate } from './block-update.js'

const engine: EngineRegistry = { fields: new Map([
  ['test/input', { exprType: 'number' }], ['test/repeat', { kind: 'repeat', exprType: 'record' }],
]), functions: new Map() }
const registry: NodeRegistry = type => ({ kind: type === 'test/repeat' ? 'repeat' : 'field', propsSchema: v.record(v.unknown()) })

function field(id: NodeId, key: string, extra?: Partial<FieldNode>): FieldNode {
  return { id, key, kind: 'field', type: 'test/input', typeVersion: 1, props: {}, layout: { span: 12 }, ...extra }
}

function repeat(id: NodeId, key: string, children: NodeId[]): Extract<Node, { kind: 'repeat' }> {
  return { id, key, children, kind: 'repeat', type: 'test/repeat', typeVersion: 1, props: {}, layout: { span: 12 } }
}

function fixture() {
  const instanceId = newId('bki')
  const blockId = newId('blk')
  const link = (sourceNodeId: NodeId, detached = false) => ({ blockId, version: 1, detached,
    link: { instanceId: detached ? newId('bki') : instanceId, sourceNodeId } })
  const original = field('nd_06', 'account')
  const account = field('nd_07', 'customer_account', { blockRef: link('nd_01') })
  const between = field('nd_0A', 'status', { logic: { visible: 'customer_account > 0' } })
  const rows = { ...repeat('nd_08', 'line_items', ['nd_09']), blockRef: link('nd_02') }
  const localAmount = field('nd_09', 'local_cost', { blockRef: link('nd_03') })
  const detached = field('nd_0C', 'old_account', { blockRef: link('nd_01', true) })
  const schema: FormSchema = { ...emptySchema('en'), pages: [{ id: 'pg_01', children: [original.id, account.id, between.id, rows.id, detached.id] }],
    nodes: Object.fromEntries([original, account, between, rows, localAmount, detached].map(node => [node.id, node])) }
  const nextAccount = field('nd_01', 'account', { label: { en: 'Account number' } })
  const nextRows = repeat('nd_02', 'expenses', ['nd_03', 'nd_04'])
  const nextCost = field('nd_03', 'cost')
  const detail = field('nd_04', 'detail', { logic: { visible: '$item.cost > 0' } })
  const summary = field('nd_05', 'total', { logic: { visible: 'account > 0' } })
  const update: Extract<BlockCatalogEntry, { source: 'tenant' }> = { source: 'tenant', id: blockId, version: 2, label: { en: 'Expense details' },
    fragment: { rootIds: [nextAccount.id, nextRows.id, summary.id],
      nodes: Object.fromEntries([nextAccount, nextRows, nextCost, detail, summary].map(node => [node.id, node])) } }
  return { schema, update, account, between, rows, localAmount, detached, instanceId }
}

test('upgrades a linked instance in place and preserves local addresses and surrounding fields', () => {
  const { schema, update, account, between, rows, localAmount, detached, instanceId } = fixture()
  const result = planBlockUpdate(schema, account.id, update, registry, engine)
  if (!result.success) return expect.unreachable(result.error)
  let modified = schema
  const inverses: Op[] = []
  for (const op of result.data.ops) {
    const result = apply(modified, op, registry)
    if (!result.success) return expect.unreachable(result.error.code)
    modified = result.data.schema
    inverses.unshift(...result.data.inverse)
  }
  const summary = Object.values(modified.nodes).find(node => 'key' in node && node.key === 'total')
  const detail = Object.values(modified.nodes).find(node => 'key' in node && node.key === 'detail')
  expect(modified.pages[0]?.children).toEqual(['nd_06', account.id, between.id, rows.id, summary?.id, detached.id])
  expect(modified.nodes[account.id]).toMatchObject({ label: { en: 'Account number' }, key: account.key,
    blockRef: { version: 2, link: { instanceId, sourceNodeId: 'nd_01' } } })
  expect(modified.nodes[rows.id]).toMatchObject({ key: rows.key, children: [localAmount.id, detail?.id] })
  expect(modified.nodes[localAmount.id]).toMatchObject({ key: localAmount.key })
  expect(summary?.logic?.visible).toBe('customer_account > 0')
  expect(detail?.logic?.visible).toBe('$item.local_cost > 0')
  expect(modified.nodes[between.id]).toBe(between)
  expect(modified.nodes[detached.id]).toBe(detached)
  expect(transformTx(schema, { ...transaction('linked-block-update', result.data.ops), mode: 'exact' }, [], registry))
    .toMatchObject({ success: true, data: { schema: modified, skipped: [] } })
  for (const op of inverses) {
    const result = apply(modified, op, registry)
    if (!result.success) return expect.unreachable(result.error.code)
    modified = result.data.schema
  }
  expect(modified).toEqual(schema)
})

test('refuses detached instances, unrelated nested fields and changes that break surrounding rules', () => {
  const { schema, update, account, rows, detached } = fixture()
  expect(planBlockUpdate(schema, detached.id, update, registry, engine)).toMatchObject({ success: false, error: 'unavailable' })
  const extra = field('nd_0D', 'existing')
  const joined = { ...schema, nodes: { ...schema.nodes, [rows.id]: { ...rows, children: [...rows.children, extra.id] }, [extra.id]: extra } }
  expect(planBlockUpdate(joined, account.id, update, registry, engine)).toMatchObject({ success: false, error: 'placement' })
  const remaining = { ...update, fragment: { rootIds: ['nd_02' as const], nodes: {
    nd_02: update.fragment.nodes.nd_02!, nd_03: update.fragment.nodes.nd_03!, nd_04: update.fragment.nodes.nd_04!,
  } } }
  expect(planBlockUpdate(schema, account.id, remaining, registry, engine)).toMatchObject({ success: false, error: 'rules' })
})
