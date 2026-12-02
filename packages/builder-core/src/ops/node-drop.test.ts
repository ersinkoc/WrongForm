import { emptySchema } from '@wrongform/schema'
import type { FormSchema, Node } from '@wrongform/schema'
import { expect, test } from 'vitest'
import { apply, nodeDropPosition, sectionGroupPosition, siblingDropTarget } from './apply.js'

const field = (id: Node['id'], key: string): Node => ({
  id, kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 }, key,
})
const section = (id: Node['id'], children: Node['id'][]): Node => ({
  id, kind: 'section', type: 'core-fields/section', typeVersion: 1, props: {}, layout: { span: 12 }, children,
})
const base: FormSchema = {
  ...emptySchema('en'), pages: [{ id: 'pg_01', children: ['nd_01', 'nd_02'] }],
  nodes: {
    nd_01: field('nd_01', 'root_name'), nd_02: section('nd_02', ['nd_03', 'nd_04']),
    nd_03: field('nd_03', 'nested_name'), nd_04: section('nd_04', ['nd_05']), nd_05: field('nd_05', 'inner_name'),
  },
}

test('resolves insertion gaps in the destination represented by the hovered card or container', () => {
  expect(nodeDropPosition(base, { anchor: 'nd_03' })).toEqual({ parent: { node: 'nd_02' }, index: 0 })
  expect(nodeDropPosition(base, { container: { node: 'nd_02' } })).toEqual({ parent: { node: 'nd_02' }, index: 2 })
  expect(nodeDropPosition(base, { container: { page: 'pg_01' } })).toEqual({ parent: { page: 'pg_01' }, index: 2 })
  expect(nodeDropPosition(base, { anchor: 'nd_99' })).toBeUndefined()
  expect(nodeDropPosition(base, { container: { node: 'nd_01' } })).toBeUndefined()
})

test('keeps within-parent ordering, moves across parents, and preserves reversible identity', () => {
  expect(nodeDropPosition(base, { anchor: 'nd_04' }, 'nd_03')).toEqual({ parent: { node: 'nd_02' }, index: 1 })
  expect(nodeDropPosition(base, { container: { node: 'nd_02' } }, 'nd_03')).toEqual({ parent: { node: 'nd_02' }, index: 1 })
  expect(nodeDropPosition(base, { container: { node: 'nd_02' } }, 'nd_04')).toBeUndefined()
  const position = nodeDropPosition(base, { anchor: 'nd_01' }, 'nd_03') ?? expect.unreachable()
  const moved = apply(base, { kind: 'node.move', nodeId: 'nd_03', ...position })
  if (!moved.success) expect.unreachable('Expected the field to move to the page')
  expect(moved.data.schema.pages[0]?.children).toEqual(['nd_03', 'nd_01', 'nd_02'])
  expect(moved.data.schema.nodes['nd_03']).toBe(base.nodes['nd_03'])
  expect(apply(moved.data.schema, moved.data.inverse[0])).toMatchObject({ success: true, data: { schema: base } })
})

test('rejects a stale source, the dragged card, and its own section subtree', () => {
  expect(nodeDropPosition(base, { anchor: 'nd_01' }, 'nd_99')).toBeUndefined()
  expect(nodeDropPosition(base, { anchor: 'nd_03' }, 'nd_03')).toBeUndefined()
  expect(nodeDropPosition(base, { anchor: 'nd_05' }, 'nd_02')).toBeUndefined()
  expect(nodeDropPosition(base, { container: { node: 'nd_04' } }, 'nd_02')).toBeUndefined()
})

test('finds an adjacent sibling without leaving the selected node’s parent', () => {
  expect(siblingDropTarget(base, 'nd_01', 1)).toEqual({ anchor: 'nd_02' })
  expect(siblingDropTarget(base, 'nd_04', -1)).toEqual({ anchor: 'nd_03' })
  expect(siblingDropTarget(base, 'nd_03', -1)).toBeUndefined()
  expect(siblingDropTarget(base, 'nd_05', 1)).toBeUndefined()
  expect(siblingDropTarget(base, 'nd_99', 1)).toBeUndefined()
})

test('groups selected siblings in document order at the first selected position', () => {
  expect(sectionGroupPosition(base, ['nd_04', 'nd_03', 'nd_04'])).toEqual({
    parent: { node: 'nd_02' }, index: 0, members: ['nd_03', 'nd_04'],
  })
  expect(sectionGroupPosition(base, ['nd_02'])).toEqual({ parent: { page: 'pg_01' }, index: 1, members: ['nd_02'] })
  expect(sectionGroupPosition(base, ['nd_03', 'nd_05'])).toBeUndefined()
  expect(sectionGroupPosition(base, ['nd_01', 'nd_99'])).toBeUndefined()
  expect(sectionGroupPosition(base, [])).toBeUndefined()
})
