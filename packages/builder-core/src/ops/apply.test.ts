import { v } from '@oxog/vld'
import { emptySchema } from '@wrongform/schema'
import type { FieldNode, FormSchema, Node, NodeId } from '@wrongform/schema'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { apply, opSchema, transactionSchema } from '../index.js'
import type { NodeRegistry, Op, OpError } from '../index.js'

const fieldProps = v.object({
  config: v.object({ enabled: v.boolean().optional() }).optional(),
  choices: v.array(v.object({ label: v.string() })).optional(),
})
const registry: NodeRegistry = (type, version) => {
  if (version !== 1) return
  if (type === 'core-fields/text' || type === 'core-fields/number') return { kind: 'field', propsSchema: fieldProps }
  if (type === 'core-fields/section') return { kind: 'section', propsSchema: v.strictObject({}) }
}

test('adds an available language reversibly and recognizes the existing tag regardless of case', () => {
  const form = fixture()
  const added = apply(form, { kind: 'form.locale.add', locale: 'pt-BR' })
  if (!added.success) expect.unreachable('Expected the available language to be added')
  expect(added.data.schema.settings.locales).toEqual(['en', 'pt-BR'])
  expect(added.data.schema.nodes).toBe(form.nodes)
  expect(apply(added.data.schema, { kind: 'form.locale.add', locale: 'pt-br' })).toMatchObject({
    success: true, data: { schema: added.data.schema, inverse: [] },
  })
  expect(apply(added.data.schema, added.data.inverse[0])).toMatchObject({ success: true, data: { schema: form } })
  expect(apply(form, { kind: 'form.locale.add', locale: 'pt_BR' })).toMatchObject({ success: false, error: { code: 'invalid_op' } })
})

function field(id: NodeId, key: string): FieldNode {
  return { id, key, kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 } }
}

function fixture(): FormSchema {
  const form = emptySchema('en')
  return {
    ...form, settings: { ...form.settings, mode: 'wizard' },
    pages: [{ id: 'pg_01', children: ['nd_01', 'nd_02'] }, { id: 'pg_02', children: [] }],
    nodes: {
      nd_01: field('nd_01', 'name'),
      nd_02: { id: 'nd_02', kind: 'section', type: 'core-fields/section', typeVersion: 1, children: ['nd_03'], props: {}, layout: { span: 12 } },
      nd_03: field('nd_03', 'contact'),
    },
    variables: [{ name: 'first', value: '1' }, { name: 'last', value: '2' }],
  }
}

const node = (schema: FormSchema, id: NodeId) => schema.nodes[id] ?? expect.unreachable(`Missing node ${id}`)

function edited(schema: FormSchema, op: Op, definitions = registry) {
  const result = apply(schema, op, definitions)
  if (!result.success) throw new Error(JSON.stringify({ kind: op.kind, error: result.error }))
  return result.data
}

function reject(schema: FormSchema, op: unknown, code: OpError['code'], definitions = registry) {
  expect(apply(schema, op, definitions)).toMatchObject({ success: false, error: { code } })
}

function undo(schema: FormSchema, inverse: readonly Op[], definitions = registry): FormSchema {
  return inverse.reduce((current, op) => edited(current, op, definitions).schema, schema)
}

test('preserves untouched branches and removes objects that a set created', () => {
  const schema = fixture()
  const result = edited(schema, { kind: 'node.set', nodeId: 'nd_01', path: ['props', 'config', 'enabled'], value: true })
  expect(result.schema.pages).toBe(schema.pages)
  expect(result.schema.settings).toBe(schema.settings)
  expect(node(result.schema, 'nd_02')).toBe(node(schema, 'nd_02'))
  expect(node(result.schema, 'nd_01').layout).toBe(node(schema, 'nd_01').layout)
  expect(node(result.schema, 'nd_01').props).toEqual({ config: { enabled: true } })
  expect(node(schema, 'nd_01').props).toEqual({})
  expect(result.inverse).toEqual([{ kind: 'node.unset', nodeId: 'nd_01', path: ['props', 'config'] }])
  expect(undo(result.schema, result.inverse)).toEqual(schema)
})

test('restores a populated page and preserves variable order', () => {
  const schema = fixture()
  const removed = edited(schema, { kind: 'page.delete', pageId: 'pg_01' })
  expect(removed.schema.nodes).toEqual({})
  expect(undo(removed.schema, removed.inverse)).toEqual(schema)
  const variable = edited(schema, { kind: 'variable.delete', name: 'first' })
  expect(variable.inverse).toEqual([{ kind: 'variable.upsert', variable: schema.variables[0], index: 0 }])
  expect(undo(variable.schema, variable.inverse)).toEqual(schema)
})

test('moves by the destination index after removal, with an exact inverse', () => {
  const schema = fixture()
  const result = edited(schema, { kind: 'node.move', nodeId: 'nd_01', parent: { page: 'pg_01' }, index: 1 })
  expect(result.schema.pages[0]?.children).toEqual(['nd_02', 'nd_01'])
  expect(result.schema.pages[1]).toBe(schema.pages[1])
  expect(result.schema.nodes).toBe(schema.nodes)
  expect(undo(result.schema, result.inverse)).toEqual(schema)
  expect(edited(schema, { kind: 'node.move', nodeId: 'nd_01', parent: { page: 'pg_01' }, index: 0 })).toEqual({ schema, inverse: [] })
  expect(edited(schema, { kind: 'page.move', pageId: 'pg_01', index: 0 })).toEqual({ schema, inverse: [] })
})

test('validates paths, node types, values, identifiers and document structure', () => {
  const schema = fixture()
  reject(schema, { kind: 'node.move', nodeId: 'nd_01', parent: { page: 'pg_01', node: 'nd_02' }, index: 0 }, 'invalid_op')
  reject(schema, { kind: 'node.set', nodeId: 'nd_01', path: ['children'], value: [] }, 'invalid_op')
  reject(schema, { kind: 'node.set', nodeId: 'nd_01', path: ['props', 'constructor'], value: true }, 'invalid_op')
  reject(schema, { kind: 'node.set', nodeId: 'nd_01', path: ['label', 'en'], value: () => 'Text' }, 'invalid_op')
  reject(schema, { kind: 'node.delete', nodeId: 'nd_04' }, 'target_deleted')
  reject(schema, { kind: 'node.move', nodeId: 'nd_01', parent: { node: 'nd_03' }, index: 0 }, 'parent_deleted')
  reject(schema, { kind: 'node.move', nodeId: 'nd_02', parent: { node: 'nd_02' }, index: 0 }, 'cycle')
  reject(schema, { kind: 'node.move', nodeId: 'nd_01', parent: { page: 'pg_01' }, index: 2 }, 'invalid_index')
  reject(schema, { kind: 'node.insert', node: node(schema, 'nd_01'), descendants: [], parent: { page: 'pg_02' }, index: 0 }, 'id_conflict')
  reject(schema, { kind: 'node.insert', node: field('nd_04', 'name'), descendants: [], parent: { page: 'pg_02' }, index: 0 }, 'invalid_structure')
  reject(schema, { kind: 'node.insert', node: field('nd_04', 'new'), descendants: [field('nd_05', 'orphan')], parent: { page: 'pg_02' }, index: 0 }, 'invalid_structure')
  reject(schema, { kind: 'node.set', nodeId: 'nd_01', path: ['logic', 'visible'], value: true }, 'invalid_value')
  reject(schema, { kind: 'node.set', nodeId: 'nd_01', path: ['props', 'config', 'enabled'], value: 'on' }, 'invalid_value')
  reject(schema, { kind: 'node.set', nodeId: 'nd_01', path: ['props', 'config', 'ignored'], value: true }, 'invalid_value')
  reject(schema, { kind: 'node.set', nodeId: 'nd_01', path: ['props', 'config'], value: true }, 'invalid_value')
  reject(schema, { kind: 'node.changeType', nodeId: 'nd_01', type: 'core-fields/section', typeVersion: 1, props: {} }, 'invalid_value')
  reject(schema, { kind: 'node.changeType', nodeId: 'nd_01', type: 'core-fields/number', typeVersion: 2, props: {} }, 'unknown_type')
  reject(schema, { kind: 'node.unset', nodeId: 'nd_01', path: ['key'] }, 'invalid_value')
  reject(schema, { kind: 'page.insert', index: 0, page: { id: 'pg_01', children: [] } }, 'id_conflict')
  reject(schema, { kind: 'page.set', pageId: 'pg_04', path: ['visible'], value: 'true' }, 'target_deleted')
  reject(schema, { kind: 'page.set', pageId: 'pg_01', path: ['visible'], value: 1 }, 'invalid_value')
  reject(schema, { kind: 'page.move', pageId: 'pg_01', index: 2 }, 'invalid_index')
  reject(schema, { kind: 'form.set', path: ['settings', 'mode'], value: 'single' }, 'invalid_structure')
  reject(schema, { kind: 'form.set', path: ['settings', 'locales', '0'], value: 'tr' }, 'invalid_value')
  reject(schema, { kind: 'form.set', path: ['print', 'showQr'], value: 'true' }, 'invalid_value')
  reject(schema, { kind: 'form.unset', path: ['submit', 'confirmation'] }, 'invalid_value')
  reject(schema, { kind: 'variable.upsert', variable: { name: 'first', value: '2' }, index: 1 }, 'invalid_index')
  reject(schema, { kind: 'variable.upsert', variable: { name: 'another', value: '2' }, index: 3 }, 'invalid_index')
  reject(schema, { kind: 'variable.delete', name: 'missing' }, 'target_deleted')
})

test('protects remaining navigation and permits restoration without a registered provider', () => {
  const schema = fixture()
  const withNav = edited(schema, { kind: 'page.set', pageId: 'pg_02', path: ['next'], value: [{ when: 'true', goto: 'pg_01' }] }).schema
  reject(withNav, { kind: 'page.delete', pageId: 'pg_01' }, 'invalid_structure')
  const remaining = edited(schema, { kind: 'page.delete', pageId: 'pg_02' }).schema
  reject(remaining, { kind: 'page.delete', pageId: 'pg_01' }, 'invalid_structure')
  const unloaded = () => undefined
  const removed = edited(schema, { kind: 'node.delete', nodeId: 'nd_02' }, unloaded)
  expect(undo(removed.schema, removed.inverse, unloaded)).toEqual(schema)
  reject(schema, { kind: 'node.set', nodeId: 'nd_01', path: ['props', 'config'], value: {} }, 'unknown_type', unloaded)
  const throwing = () => { throw new Error('Failure in the supplied registry') }
  reject(schema, { kind: 'node.set', nodeId: 'nd_01', path: ['props', 'config'], value: {} }, 'invalid_value', throwing)
})

test('preserves empty insertions and rejects edits without a reversible target', () => {
  const schema = fixture()
  const page = edited(schema, { kind: 'page.insert', index: 2, page: { id: 'pg_03', children: [] } })
  expect(page.schema.nodes).toBe(schema.nodes)
  expect(undo(page.schema, page.inverse)).toEqual(schema)
  expect(edited(schema, { kind: 'form.set', path: ['print', 'showQr'], value: schema.print.showQr }).schema).toBe(schema)
  reject(schema, { kind: 'node.set', nodeId: 'nd_0F', path: ['sensitive'], value: true }, 'target_deleted')
  reject(schema, { kind: 'node.move', nodeId: 'nd_0F', parent: { page: 'pg_02' }, index: 0 }, 'target_deleted')
  reject(schema, { kind: 'node.insert', node: field('nd_0F', 'extra'), descendants: [], parent: { page: 'pg_0F' }, index: 0 }, 'parent_deleted')
  reject(schema, { kind: 'node.insert', node: field('nd_0F', 'extra'), descendants: [], parent: { page: 'pg_02' }, index: 1 }, 'invalid_index')
  reject(schema, { kind: 'page.insert', index: 3, page: { id: 'pg_03', children: [] } }, 'invalid_index')
  reject(schema, { kind: 'page.delete', pageId: 'pg_03' }, 'target_deleted')
  reject(schema, { kind: 'node.changeType', nodeId: 'nd_0F', type: 'core-fields/text', typeVersion: 1, props: {} }, 'target_deleted')
  reject(schema, { kind: 'node.set', nodeId: 'nd_01', path: ['props', 'choices'], value: [{ label: 'One', ignored: true }] }, 'invalid_value')
  const choices = edited(schema, { kind: 'node.set', nodeId: 'nd_01', path: ['props', 'choices'], value: [{ label: 'One' }] })
  expect(undo(choices.schema, choices.inverse)).toEqual(schema)
  const unmanaged = { ...schema, nodes: { ...schema.nodes, nd_01: { ...node(schema, 'nd_01'), props: { ignored: true } } } }
  reject(unmanaged, { kind: 'node.unset', nodeId: 'nd_01', path: ['props', 'ignored'] }, 'invalid_value')
  reject(schema, { get kind() { throw new Error('Unreadable operation') } }, 'invalid_op')
})

test('validates transaction envelopes and keeps values portable', () => {
  const op = { kind: 'form.set', path: ['print', 'showQr'], value: true }
  const tx = { txId: 'import-001', baseRev: 4, source: 'import', label: 'Print setup', ops: [{ opId: 'first', op }] }
  expect(transactionSchema.safeParse(tx).success).toBe(true)
  expect(transactionSchema.safeParse({ ...tx, ops: [] }).success).toBe(false)
  expect(transactionSchema.safeParse({ ...tx, ops: [...tx.ops, ...tx.ops] }).success).toBe(false)
  expect(transactionSchema.safeParse({ ...tx, baseRev: -1 }).success).toBe(false)
  expect(opSchema.safeParse({ ...op, value: undefined }).success).toBe(false)
})

const edits = fc.array(fc.record({ choice: fc.integer({ min: 0, max: 16 }), value: fc.string({ maxLength: 12 }) }), { minLength: 1, maxLength: 16 })

function selectEdit(schema: FormSchema, choice: number, value: string): Op {
  switch (choice) {
    case 0: return { kind: 'node.set', nodeId: 'nd_01', path: ['label', 'en'], value }
    case 1: return { kind: 'node.unset', nodeId: 'nd_01', path: ['label'] }
    case 2: return { kind: 'node.set', nodeId: 'nd_01', path: ['props', 'config', 'enabled'], value: value.length % 2 === 0 }
    case 3: return { kind: 'node.move', nodeId: 'nd_01', parent: value.length % 2 ? { node: 'nd_02' } : { page: 'pg_01' }, index: 0 }
    case 4: return { kind: 'node.changeType', nodeId: 'nd_01', type: value.length % 2 ? 'core-fields/number' : 'core-fields/text', typeVersion: 1, props: {} }
    case 5: return Object.hasOwn(schema.nodes, 'nd_04') ? { kind: 'node.delete', nodeId: 'nd_04' }
      : { kind: 'node.insert', parent: { page: 'pg_02' }, index: 0, node: field('nd_04', 'temporary'), descendants: [] }
    case 6: return { kind: 'page.set', pageId: 'pg_01', path: ['description', 'en'], value }
    case 7: return { kind: 'page.unset', pageId: 'pg_01', path: ['description'] }
    case 8: return schema.pages.some(page => page.id === 'pg_03') ? { kind: 'page.delete', pageId: 'pg_03' }
      : { kind: 'page.insert', index: 1, page: { id: 'pg_03', children: ['nd_05'] }, nodes: [field('nd_05', 'extra')] }
    case 9: return { kind: 'page.move', pageId: 'pg_02', index: value.length % schema.pages.length }
    case 10: return { kind: 'form.set', path: ['settings', 'embed', 'allowedOrigins'], value: [value] }
    case 11: return { kind: 'form.unset', path: ['settings', 'embed'] }
    case 12: return { kind: 'form.set', path: ['print', 'footer', 'en'], value }
    case 13: return { kind: 'form.set', path: ['submit', 'buttonLabel', 'en'], value }
    case 14: return { kind: 'variable.upsert', variable: { name: 'first', value } }
    case 15: return schema.variables.some(variable => variable.name === 'last') ? { kind: 'variable.delete', name: 'last' }
      : { kind: 'variable.upsert', variable: { name: 'last', value }, index: 0 }
    default: return { kind: 'node.set', nodeId: 'nd_01', path: ['layout', 'span'], value: 1 + value.length % 12 }
  }
}

test('restores the original schema after 5,000 generated sequences', () => {
  const original = fixture()
  fc.assert(fc.property(edits, steps => {
    let schema = original
    const history: Op[][] = []
    for (const { choice, value } of steps) {
      const next = edited(schema, selectEdit(schema, choice, value))
      schema = next.schema
      history.unshift(next.inverse)
    }
    expect(undo(schema, history.flat())).toEqual(original)
  }), { seed: 230194, numRuns: 5_000 })
}, 60_000)

test('preserves the root position of a restored nested subtree', () => {
  const schema = fixture()
  const section: Node = { id: 'nd_04', kind: 'section', type: 'core-fields/section', typeVersion: 1, children: ['nd_05'], props: {}, layout: { span: 12 } }
  const inserted = edited(schema, { kind: 'node.insert', node: section, descendants: [field('nd_05', 'extra')], parent: { node: 'nd_02' }, index: 0 })
  const removed = edited(inserted.schema, { kind: 'node.delete', nodeId: 'nd_04' })
  expect(removed.schema).toEqual(schema)
  expect(undo(removed.schema, removed.inverse)).toEqual(inserted.schema)
})
