import { emptySchema } from '@wrongform/schema'
import type { FieldNode, FormSchema, NodeId, Page } from '@wrongform/schema'
import type { EngineRegistry } from '@wrongform/engine'
import { expect, test } from 'vitest'
import { formLogicGraph } from './logic-graph.js'

const registry: EngineRegistry = { fields: new Map([['sample/amount', { exprType: 'number' }]]), functions: new Map() }

function field(id: NodeId, key: string, logic?: FieldNode['logic']): FieldNode {
  return { id, key, logic: logic ?? {}, type: 'sample/amount', typeVersion: 1, kind: 'field', props: {}, layout: { span: 12 } }
}

function form(nodes: FieldNode[], pages: Page[]): FormSchema {
  const schema = emptySchema('en')
  return { ...schema, nodes: Object.fromEntries(nodes.map(node => [node.id, node])), pages,
    settings: { ...schema.settings, mode: 'wizard' } }
}

test('projects authored dependencies, deduplicates field pairs and keeps ordered page branches', () => {
  const schema = { ...form([
    field('nd_01', 'amount'), field('nd_02', 'details', { visible: 'amount > $var.limit', required: 'amount > 100' }),
    field('nd_03', 'unrelated'),
  ], [{ id: 'pg_01', children: ['nd_01'], next: [{ when: 'amount > 50', goto: 'pg_02' }, { when: 'true', goto: '$submit' }] },
    { id: 'pg_02', children: ['nd_02', 'nd_03'] }]), variables: [{ name: 'limit', value: '10' }] }
  const graph = formLogicGraph(schema, registry)
  expect(graph.nodes).toEqual([{ kind: 'page', id: 'pg_01' }, { kind: 'page', id: 'pg_02' },
    { kind: 'field', id: 'nd_01' }, { kind: 'field', id: 'nd_02' }, { kind: 'variable', id: '$var.limit' }, { kind: 'submit', id: '$submit' }])
  expect(graph.diagnostics).toBe(0)
  expect(graph.edges).toEqual(expect.arrayContaining([
    { kind: 'dependency', from: 'nd_01', to: 'nd_02', cyclic: false, expressions: ['amount > $var.limit', 'amount > 100'] },
    { kind: 'dependency', from: '$var.limit', to: 'nd_02', cyclic: false, expressions: ['amount > $var.limit'] },
    { kind: 'dependency', from: 'nd_01', to: 'pg_01', cyclic: false, expressions: ['amount > 50'] },
    { kind: 'transition', from: 'pg_01', to: 'pg_02', order: 1, condition: 'amount > 50' },
    { kind: 'transition', from: 'pg_01', to: '$submit', order: 2, condition: 'true' },
  ]))
  expect(graph.edges).toHaveLength(5)
})

test('marks actual engine cycles while keeping independent nodes and self references', () => {
  const graph = formLogicGraph(form([
    field('nd_01', 'a', { value: 'b' }), field('nd_02', 'b', { value: 'a' }),
    field('nd_03', 'c', { value: 'c' }), field('nd_04', 'bad', { value: '1 +' }),
  ], [{ id: 'pg_01', children: ['nd_01', 'nd_02', 'nd_03', 'nd_04'] }]), registry)
  expect(graph.diagnostics).toBeGreaterThanOrEqual(3)
  expect(graph.nodes.map(node => node.id)).toEqual(['pg_01', 'nd_01', 'nd_02', 'nd_03', 'nd_04'])
  expect(graph.edges).toHaveLength(3)
  expect(graph.edges).toEqual(expect.arrayContaining([
    { kind: 'dependency', from: 'nd_01', to: 'nd_02', cyclic: true, expressions: ['a'] },
    { kind: 'dependency', from: 'nd_02', to: 'nd_01', cyclic: true, expressions: ['b'] },
    { kind: 'dependency', from: 'nd_03', to: 'nd_03', cyclic: true, expressions: ['c'] },
  ]))
})
