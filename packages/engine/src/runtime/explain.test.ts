import { v } from '@oxog/vld'
import { emptySchema } from '@wrongform/schema'
import type { FieldNode, FormSchema, Node, NodeId } from '@wrongform/schema'
import { expect, test, vi } from 'vitest'
import { analyzeForm, createFormEngine, standardFunctions } from '../index.js'
import type { EngineRegistry } from '../index.js'

const registry: EngineRegistry = {
  fields: new Map([
    ['test/number', { exprType: 'number', valueSchema: () => v.number() }],
    ['test/boolean', { exprType: 'boolean', valueSchema: () => v.boolean() }],
    ['test/repeat', { kind: 'repeat', exprType: 'record' }],
    ['test/section', { kind: 'section', exprType: 'record' }],
  ]),
  functions: new Map(standardFunctions.map(definition => [definition.name, definition])),
}

function field(id: NodeId, key: string, logic?: FieldNode['logic'], type: Node['type'] = 'test/number'): FieldNode {
  return { id, kind: 'field', key, type, typeVersion: 1, props: {}, layout: { span: 12 }, ...(logic && { logic }) }
}

function scopeNode(id: NodeId, children: NodeId[]): Node {
  return { id, type: 'test/section', kind: 'section', children, typeVersion: 1, props: {}, layout: { span: 12 } }
}

function fixture(nodes: Node[], roots: NodeId[], input: Readonly<Record<string, unknown>>) {
  const schema: FormSchema = { ...emptySchema('en'), pages: [{ id: 'pg_01', children: roots }],
    nodes: Object.fromEntries(nodes.map(node => [node.id, node])) }
  const analysis = analyzeForm(schema, registry)
  if (!analysis.success) throw new Error(JSON.stringify(analysis.error))
  return createFormEngine({ schema, registry, analysis: analysis.data, initialValues: input,
    context: { now: '2026-12-01T10:00:00Z', timezone: 'UTC', locale: 'en' } })
}

test('explains effective visibility, dependencies and skipped expressions without editing the form', () => {
  const engine = fixture([
    field('nd_01', 'qty'),
    field('nd_02', 'flag', undefined, 'test/boolean'),
    { ...scopeNode('nd_03', ['nd_04', 'nd_05']), logic: { visible: 'flag' } },
    field('nd_04', 'slotted', { visible: 'flag and qty >= 2' }),
    field('nd_05', 'conditional', { visible: 'qty >= 2' }),
  ], ['nd_01', 'nd_02', 'nd_03'], { qty: 3, flag: false })
  const notify = vi.fn()
  const unsubscribe = engine.subscribe(notify)
  const snapshot = engine.getState()
  expect(engine.explain('nd_04.visible')).toMatchObject({
    address: 'nd_04.visible', source: 'flag and qty >= 2', value: false,
    path: ['nodes', 'nd_04', 'logic', 'visible'], diagnostics: [],
    dependencies: expect.arrayContaining([
      { address: 'nd_02.value', value: false }, { address: 'nd_01.value', value: 3 }, { address: 'nd_03.visible', value: false },
    ]),
    trace: { evaluations: 1, value: false, children: [
      { source: 'flag', evaluations: 1, value: false }, { source: 'qty >= 2', evaluations: 0 },
    ] },
  })
  expect(engine.explain('nd_05.visible')).toMatchObject({ value: false, trace: { value: true } })
  expect(engine.explain('pg_01.visible')).toMatchObject({ value: true, source: true, trace: { value: true } })
  expect(engine.explain('nd_01.value')).toMatchObject({ value: 3, path: ['nodes', 'nd_01', 'logic', 'value'] })
  expect(engine.explain('missing.cell')).toBeUndefined()
  expect(engine.getState()).toEqual(snapshot)
  expect(notify).not.toHaveBeenCalled()
  engine.setValue(['flag'], true)
  expect(engine.explain('nd_04.visible')).toMatchObject({ value: true, trace: { children: [
    { source: 'flag', value: true }, { source: 'qty >= 2', evaluations: 1, value: true },
  ] } })
  unsubscribe()
})

test('resolves sibling, parent and root dependencies for an active repeat instance', () => {
  const repeat = (id: NodeId, key: string, children: NodeId[]): Node => ({
    id, key, kind: 'repeat', children, type: 'test/repeat', typeVersion: 1, props: { min: 1, max: 2 }, layout: { span: 12 },
  })
  const engine = fixture([
    field('nd_01', 'minimum'),
    repeat('nd_02', 'groups', ['nd_03', 'nd_04']),
    field('nd_03', 'quota'),
    repeat('nd_04', 'rows', ['nd_05', 'nd_06']),
    field('nd_05', 'qty'),
    field('nd_06', 'note', { visible: '$item.qty >= $parent.quota and $item.qty >= minimum' }),
  ], ['nd_01', 'nd_02'], { minimum: 4, groups: [{ quota: 6, rows: [{ qty: 2 }, { qty: 7 }] }] })
  expect(engine.explain('nd_06.visible@groups.0.rows.0')).toMatchObject({ value: false })
  expect(engine.explain('nd_06.visible@groups.0.rows.1')).toMatchObject({ value: true, dependencies: expect.arrayContaining([
    { address: 'nd_01.value', value: 4 },
    { address: 'nd_03.value@groups.0', value: 6 },
    { address: 'nd_05.value@groups.0.rows.1', value: 7 },
  ]) })
  expect(engine.explain('nd_04.value')).toBeUndefined()
  expect(engine.explain('nd_04.value@groups.0')?.dependencies).toEqual(expect.arrayContaining([
    { address: 'nd_05.value@groups.0.rows.0', value: 2 },
    { address: 'nd_05.value@groups.0.rows.1', value: 7 },
  ]))
  engine.removeRepeatItem(['groups', 0, 'rows'], 1)
  expect(engine.explain('nd_06.visible@groups.0.rows.1')).toBeUndefined()
})

test('describes the applied default without re-evaluating the cached value', () => {
  const engine = fixture([field('nd_01', 'qty'), field('nd_02', 'result', { default: 'qty + 2' })], ['nd_01', 'nd_02'], { qty: 3 })
  engine.setValue(['qty'], 20)
  const explanation = engine.explain('nd_02.default')
  expect(explanation).toMatchObject({ source: 'qty + 2', value: 5 })
  expect(explanation?.trace).toBeUndefined()
})

test('reports repeated evaluation and the last result of a lazy list predicate', () => {
  const engine = fixture([
    field('nd_01', 'test', { visible: 'any([1, 2, 3], $item > 1)' }),
  ], ['nd_01'], {})
  expect(engine.explain('nd_01.visible')).toMatchObject({ value: true, trace: { children: [
    { source: '[1, 2, 3]', evaluations: 1, value: [1, 2, 3] },
    { source: '$item > 1', evaluations: 2, value: true },
  ] } })
})

test('evaluates a print condition per row without changing form visibility', () => {
  const printed = (id: NodeId, key: string, hidden: boolean | string) => ({ ...field(id, key), print: { hidden } })
  const engine = fixture([
    field('nd_01', 'kind'), printed('nd_02', 'tax_no', "kind != 'company'"),
    { ...field('nd_03', 'rows'), kind: 'repeat', children: ['nd_04', 'nd_05'] }, field('nd_04', 'qty'),
    printed('nd_05', 'note', '$item.qty < 5'), printed('nd_06', 'approval', "$submission.status != 'approved'"), printed('nd_07', 'internal', true),
  ], ['nd_01', 'nd_02', 'nd_03', 'nd_06', 'nd_07'], { kind: 'person', tax_no: 'T-1', rows: [{ qty: 2 }, { qty: 7 }] })
  const state = () => engine.getState().nodes
  expect(state().get('nd_02')).toMatchObject({ visible: true, printHidden: true, value: 'T-1' })
  engine.setValue(['kind'], 'company')
  expect(state().get('nd_02')).toMatchObject({ visible: true, printHidden: false })
  expect(state().get('nd_05@rows.0')?.printHidden).toBe(true)
  expect(state().get('nd_05@rows.1')?.printHidden).toBe(false)
  expect(state().get('nd_06')?.printHidden).toBe(true)
  expect(state().get('nd_07')).not.toHaveProperty('printHidden')
  expect(engine.explain('nd_02.printHidden')).toMatchObject({ value: false, source: "kind != 'company'" })
  expect(engine.getState().diagnostics).toEqual([])
})
