import { v } from '@oxog/vld'
import { expect, test } from 'vitest'
import type { FormSchema, Node } from '@wrongform/schema'
import { builderClipboardType, createBuilderStore, readBuilderClipboard, writeBuilderClipboard } from '../index.js'
import type { BuilderRejection } from '../index.js'
import { draft, field } from '../ops/fixtures/draft.js'
import { copyNodes, pasteNodes } from './clipboard.js'

const repeat = (id: Node['id'], key: string, children: Node['id'][]): Node => ({
  id, kind: 'repeat', type: 'core-fields/repeat', typeVersion: 1, key, children, props: { display: 'cards' }, layout: { span: 12 },
})

test('copies whole selected subtrees once in form order and writes structured data and plain labels', () => {
  const schema = draft()
  schema.nodes.nd_04 = { ...schema.nodes.nd_04!, label: { en: 'Address', tr: 'Adres' } }
  schema.nodes.nd_06 = { ...field('nd_06'), label: { en: 'Street' } }
  const store = createBuilderStore({ schema, rev: 0 })
  store.select(['nd_06', 'nd_04', 'nd_02'])
  const payload = store.copy()
  expect(payload.fragment.rootIds).toEqual(['nd_02', 'nd_04'])
  expect(Object.keys(payload.fragment.nodes)).toEqual(['nd_02', 'nd_04', 'nd_06'])
  expect(payload.fragment.nodes.nd_04).not.toBe(schema.nodes.nd_04)

  const data = new Map<string, string>()
  const clipboard = typeof DataTransfer === 'function' ? new DataTransfer()
    : { setData: data.set.bind(data), getData: (type: string) => data.get(type) ?? '' }
  writeBuilderClipboard(clipboard, { ...payload, fragment: { rootIds: [], nodes: {} } }, 'en')
  expect(clipboard.getData('text/plain')).toBe('')
  writeBuilderClipboard(clipboard, payload, 'tr', 'en')
  expect(clipboard.getData('text/plain')).toBe('nd_02\nAdres\nStreet')
  expect(readBuilderClipboard(clipboard)).toEqual(payload)
  clipboard.setData(builderClipboardType, '{')
  expect(readBuilderClipboard(clipboard)).toBeUndefined()
  clipboard.setData(builderClipboardType, '{"kind":"wrongform/nodes","version":2}')
  expect(readBuilderClipboard(clipboard)).toBeUndefined()
  clipboard.setData(builderClipboardType, '')
  expect(readBuilderClipboard(clipboard)).toBeUndefined()
})

test('selects pasted roots together when the editor asks for it', () => {
  const schema = draft()
  const page = schema.pages[0] ?? expect.unreachable('Expected the source page')
  const store = createBuilderStore({ schema, rev: 5 })
  store.select(['nd_01', 'nd_02'])
  store.paste(store.copy(), { page: page.id }, page.children.length, { selectInserted: true, label: 'Paste fields' })
  const { schema: edited, selection, pending } = store.getSnapshot()
  expect(selection).toEqual(edited.pages[0]?.children.slice(-2))
  expect(selection).toHaveLength(2)
  expect(selection).not.toContain('nd_01')
  expect(selection).not.toContain('nd_02')
  expect(pending).toEqual([expect.objectContaining({ label: 'Paste fields', ops: [expect.anything(), expect.anything()] })])
})

test('renames keys and scoped references atomically while preserving literals and list item bindings', () => {
  const schema = draft()
  schema.nodes.nd_01 = { ...field('nd_01'), key: 'amount' }
  schema.nodes.nd_02 = { ...field('nd_02'), kind: 'field', key: 'total', label: { en: 'amount {{amount}}' },
    description: { en: '{{  amount  }}: {{ sum([amount, 1]) }} {{ \'}}\' + amount }} {{ }}' },
    print: { label: { en: '{{ amount }}' } },
    placeholder: { en: 'amount' },
    logic: { visible: 'amount > 0 and "amount" != ""', value: 'sum([1], $item + amount)' },
    props: { optionsSource: { kind: 'dataSource', params: { input: 'amount', keep: 3 } } },
    validations: [{ id: 'core-validators/min', params: { min: { $expr: 'amount' }, note: 'amount' }, when: 'amount > 0' }],
  }
  schema.nodes.nd_03 = { ...field('nd_03'), key: 'amount_2' }
  const store = createBuilderStore({ schema, rev: 4 })
  store.select(['nd_02', 'nd_01'])
  const payload = store.copy()
  store.paste(payload, { node: 'nd_05' }, 0)
  const { schema: pasted, pending } = store.getSnapshot()
  const section = pasted.nodes.nd_05
  if (section?.kind !== 'section') throw new Error('Missing fixture section')
  expect(section.children).toHaveLength(2)
  expect(section.children).not.toContain('nd_01')
  const [amount, total] = section.children.map(id => pasted.nodes[id])
  expect(amount).toMatchObject({ key: 'amount_3' })
  expect(total).toMatchObject({ key: 'total_2', label: { en: 'amount {{amount_3}}' },
    description: { en: '{{  amount_3  }}: {{ sum([amount_3, 1]) }} {{ "}}" + amount_3 }} {{ }}' },
    print: { label: { en: '{{ amount_3 }}' } }, placeholder: { en: 'amount' },
    logic: { visible: 'amount_3 > 0 and "amount" != ""', value: 'sum([1], $item + amount_3)' },
    props: { optionsSource: { params: { input: 'amount_3', keep: 3 } } },
    validations: [{ params: { min: { $expr: 'amount_3' }, note: 'amount' }, when: 'amount_3 > 0' }],
  })
  expect(pending).toEqual([expect.objectContaining({ baseRev: 4, ops: [expect.anything(), expect.anything()] })])
  expect(pasted.nodes.nd_01).toBe(schema.nodes.nd_01)
  expect(payload.fragment.nodes.nd_01).toMatchObject({ key: 'amount' })
})

test('rebinds declared text templates when a paragraph is copied with its referenced field', () => {
  const schema = draft()
  schema.nodes.nd_01 = { ...field('nd_01'), key: 'amount' }
  schema.nodes.nd_07 = { id: 'nd_07', kind: 'display', type: 'core-display/paragraph', typeVersion: 1,
    props: { text: { en: '**Total {{ amount }}**' }, plain: { en: '{{ amount }}' } }, layout: { span: 12 } }
  const page = schema.pages[0] ?? expect.unreachable()
  page.children.push('nd_07')
  const result = pasteNodes(schema, copyNodes(schema, ['nd_01', 'nd_07']), { page: page.id }, page.children.length,
    type => type === 'core-display/paragraph' ? { kind: 'display', propsSchema: v.record(v.unknown()), textTemplates: ['text'] } : undefined)
  expect(result).toMatchObject({ success: true, data: [
    { kind: 'node.insert', node: { key: 'amount_2' } },
    { kind: 'node.insert', node: { kind: 'display', props: { text: { en: '**Total {{ amount_2 }}**' }, plain: { en: '{{ amount }}' } } } },
  ] })
})

function repeated(): FormSchema {
  const schema = draft()
  schema.nodes.nd_02 = repeat('nd_02', 'items', ['nd_07', 'nd_08'])
  schema.nodes.nd_07 = { ...field('nd_07'), key: 'qty' }
  schema.nodes.nd_08 = repeat('nd_08', 'extras', ['nd_09'])
  schema.nodes.nd_09 = { ...field('nd_09'), key: 'qty', logic: { value: '$item.qty + $parent.qty' } }
  schema.nodes.nd_01 = { ...field('nd_01'), key: 'qty' }
  return schema
}

test('duplicates a repeat member after its source and selects the new scoped field', () => {
  const schema = repeated()
  schema.nodes.nd_07 = { ...field('nd_07'), key: 'qty', logic: { visible: '$item.qty > 0' } }
  const store = createBuilderStore({ schema, rev: 5 })
  store.select(['nd_01'])
  store.duplicate('nd_07', { label: 'Duplicate field' })
  const { schema: edited, selection, pending } = store.getSnapshot()
  const parent = edited.nodes.nd_02
  if (parent?.kind !== 'repeat') throw new Error('Missing fixture repeat')
  const [original, copy, next] = parent.children
  expect([original, next]).toEqual(['nd_07', 'nd_08'])
  expect(copy).toBeDefined()
  expect(copy).not.toBe(original)
  expect(selection).toEqual([copy])
  expect(edited.nodes[copy!]).toMatchObject({ key: 'qty_2', logic: { visible: '$item.qty_2 > 0' } })
  expect(edited.nodes.nd_07).toBe(schema.nodes.nd_07)
  expect(pending).toEqual([expect.objectContaining({ baseRev: 5, label: 'Duplicate field',
    ops: [expect.objectContaining({ op: expect.objectContaining({ kind: 'node.insert', parent: { node: 'nd_02' }, index: 1 }) })],
  })])
})

test('binds copied repeat members in the destination scope and preserves inner repeat keys', () => {
  const schema = repeated()
  schema.nodes.nd_08 = { ...schema.nodes.nd_08!, props: {
    display: 'cards', count: '$item["qty"]', itemLabel: { en: '{{ $parent.qty }}' },
    addLabel: { en: 'Add {{ $item.qty }}' },
  } }
  const store = createBuilderStore({ schema, rev: 0 })
  store.select(['nd_07', 'nd_08'])
  const payload = store.copy()
  expect(payload.sourceRepeats).toEqual({ nd_07: ['nd_02'], nd_08: ['nd_02'] })
  store.paste(payload, { node: 'nd_02' }, 1)
  store.paste(payload, { page: 'pg_02' }, 0)
  const { schema: result } = store.getSnapshot()
  const source = result.nodes.nd_02
  if (source?.kind !== 'repeat') throw new Error('Missing fixture repeat')
  for (const [ids, quantity, count] of [[source.children.slice(1, 3), '$parent.qty_2', '$item.qty_2'],
    [result.pages[1]?.children.slice(0, 2) ?? [], 'qty_2', 'qty_2']] as const) {
    const [qty, extras] = ids.map(id => result.nodes[id])
    expect(qty).toMatchObject({ key: 'qty_2' })
    expect(extras).toMatchObject({ kind: 'repeat', props: {
      count, itemLabel: { en: `{{ ${quantity} }}` }, addLabel: { en: `Add {{ ${count} }}` },
    } })
    if (extras?.kind !== 'repeat') throw new Error('Missing pasted repeat')
    expect(extras.children).not.toContain('nd_09')
    expect(result.nodes[extras.children[0]!]).toMatchObject({ key: 'qty', logic: { value: `$item.qty + ${quantity}` } })
  }
})

test('maps root fields into a repeat but keeps external references and collision-free variables', () => {
  const schema = { ...repeated(), variables: [{ name: 'factor', value: '2' }] }
  schema.nodes.nd_03 = { ...field('nd_03'), logic: { value: 'qty * $var.factor + sum(items, $item.qty)' } }
  const store = createBuilderStore({ schema, rev: 0 })
  store.select(['nd_01', 'nd_03'])
  const payload = store.copy()
  const variables = [{ name: 'factor', value: '3' }, { name: 'factor_2', value: '$var.factor + 1' }]
  store.paste({ ...payload, fragment: { ...payload.fragment, variables } }, { node: 'nd_02' }, 0)
  const { schema: result } = store.getSnapshot()
  expect(result.variables).toEqual([{ name: 'factor', value: '2' }, { name: 'factor_3', value: '3' },
    { name: 'factor_2', value: '$var.factor_3 + 1' }])
  const target = result.nodes.nd_02
  if (target?.kind !== 'repeat') throw new Error('Missing fixture repeat')
  expect(result.nodes[target.children[1]!]?.logic?.value).toBe('$item.qty_2 * $var.factor_3 + sum(items, $item.qty)')
})

test('rejects invalid payloads, parent and index without changing the optimistic snapshot', () => {
  const rejected: BuilderRejection[] = []
  const store = createBuilderStore({ schema: draft(), rev: 0, onRejected: error => rejected.push(error) })
  const empty = store.getSnapshot()
  store.paste(store.copy(), { page: 'pg_01' }, 0)
  expect(store.getSnapshot()).toBe(empty)
  store.select(['nd_01', 'nd_03'])
  const snapshot = store.getSnapshot()
  const payload = store.copy()
  store.paste({ ...payload, fragment: { ...payload.fragment, rootIds: ['nd_09'] } }, { page: 'pg_01' }, 0)
  store.paste(payload, { node: 'nd_01' }, 0)
  store.paste(payload, { page: 'pg_01' }, 100)
  store.paste({ ...payload, kind: 'wrongform/invalid' } as unknown as typeof payload, { page: 'pg_01' }, 0)
  store.paste({ ...payload, sourceRepeats: { nd_06: ['nd_02'] } }, { page: 'pg_01' }, 0)
  store.paste({ ...payload, fragment: { ...payload.fragment, variables: [{ name: 'factor', value: '1' }, { name: 'factor', value: '2' }] } },
    { page: 'pg_01' }, 0)
  expect(store.getSnapshot()).toBe(snapshot)
  expect(rejected.map(item => item.code)).toEqual(['invalid_structure', 'parent_deleted', 'invalid_index', 'invalid_op', 'invalid_op', 'invalid_value'])
})

test('rejects the whole paste if a copied binding would be shadowed in a list argument', () => {
  const schema = repeated()
  schema.nodes.nd_03 = { ...field('nd_03'), logic: { value: 'sum([1], $item + qty)' } }
  const rejected: BuilderRejection[] = []
  const store = createBuilderStore({ schema, rev: 0, onRejected: error => rejected.push(error) })
  store.select(['nd_01', 'nd_03'])
  const snapshot = store.getSnapshot()
  store.paste(store.copy(), { node: 'nd_02' }, 0)
  expect(store.getSnapshot()).toBe(snapshot)
  expect(rejected).toEqual([expect.objectContaining({ code: 'invalid_value', path: ['fragment'] })])
})

test('merges names from separate repeat scopes without mixing their references', () => {
  const schema = repeated()
  schema.nodes.nd_07 = { ...field('nd_07'), key: 'qty', logic: { value: '$item.qty' } }
  schema.nodes.nd_09 = { ...field('nd_09'), key: 'qty', logic: { value: '$item.qty + $parent.qty' } }
  const store = createBuilderStore({ schema, rev: 0 })
  store.select(['nd_09', 'nd_07'])
  store.paste(store.copy(), { page: 'pg_02' }, 0)
  const result = store.getSnapshot().schema
  const firstTwo = result.pages[1]?.children.slice(0, 2).map(id => result.nodes[id])
  expect(firstTwo).toMatchObject([{ key: 'qty_2', logic: { value: 'qty_2' } },
    { key: 'qty_3', logic: { value: 'qty_3 + qty_2' } }])
})
