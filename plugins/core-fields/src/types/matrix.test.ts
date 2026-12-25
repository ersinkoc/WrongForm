import type { FieldNode, FormSchema } from '@wrongform/plugin-sdk/client'
import { expect, test } from 'vitest'
import { matrixField } from './matrix.js'

test('validates matrix rows and column types in single and multiple modes', () => {
  const props = matrixField.propsSchema.parse(matrixField.defaultProps)
  const single = matrixField.valueSchema?.(props)
  expect(single?.safeParse({ 'row-1': 'column-2' }).success).toBe(true)
  for (const invalid of [{ unknown: 'column-2' }, { 'row-1': 'unknown' }, { 'row-1': ['column-1'] }]) {
    expect(single?.safeParse(invalid).success).toBe(false)
  }
  const multiple = matrixField.valueSchema?.({ ...props, multiple: true })
  expect(multiple?.safeParse({ 'row-2': ['column-1', 'column-2'] }).success).toBe(true)
  for (const invalid of [{ 'row-2': 'column-1' }, { 'row-2': ['column-1', 'column-1'] }, { 'row-2': ['unknown'] }, { 'row-2': [] }]) {
    expect(multiple?.safeParse(invalid).success).toBe(false)
  }
  expect(matrixField.isEmpty?.({}, props)).toBe(true)
  expect(matrixField.isEmpty?.({ 'row-1': 'column-1' }, props)).toBe(false)
})


test('exports a column per configured matrix row, including empty and multiple answers', () => {
  const props = matrixField.propsSchema.parse(matrixField.defaultProps)
  const node: FieldNode = { id: 'nd_choices', kind: 'field', type: 'core-fields/matrix', typeVersion: 1, key: 'choices',
    layout: { span: 12 }, props, label: { tr: 'Tercihler' } }
  expect(matrixField.export?.columns(node, props)).toEqual([
    { suffix: 'row.row-1', label: { en: 'Tercihler · Row 1', tr: 'Tercihler · Satır 1' } },
    { suffix: 'row.row-2', label: { en: 'Tercihler · Row 2', tr: 'Tercihler · Satır 2' } },
  ])
  expect(matrixField.export?.cells({ 'row-1': 'column-2' }, props, 'en')).toEqual(['column-2', null])
  expect(matrixField.export?.cells({ 'row-2': ['column-1', 'column-2'] }, { ...props, multiple: true }, 'tr'))
    .toEqual([null, '["column-1","column-2"]'])
  expect(matrixField.export?.cells({ unrelated: 'column-1' }, props, 'tr')).toEqual([null, null])
})

const conditional = matrixField.propsSchema.parse({
  rows: [{ value: 'a', label: { en: 'A' } }, { value: 'b', label: { en: 'B' }, visible: 'children > 0' }],
  columns: [{ value: 'x', label: { en: 'X' } }, { value: 'y', label: { en: 'Y' }, visible: 'product == "y"' }],
})
const shown = { 'rows.1.visible': true, 'columns.1.visible': true }

test('drops answers of hidden rows and columns and keeps unknown keys for validation', () => {
  const resolve = (value: Record<string, string | string[]>, expressionProps: Record<string, unknown>) =>
    matrixField.resolveValue?.(value, conditional, expressionProps)
  const single = { a: 'y', b: 'x' }
  expect(resolve(single, shown)).toBe(single)
  expect(resolve(single, { ...shown, 'rows.1.visible': false })).toEqual({ a: 'y' })
  expect(resolve(single, { ...shown, 'columns.1.visible': null })).toEqual({ b: 'x' })
  expect(resolve({ a: ['x', 'y'], b: ['y'] }, { ...shown, 'columns.1.visible': false })).toEqual({ a: ['x'] })
  expect(resolve({ a: 'y', b: 'x' }, {})).toBeNull()
  expect(resolve({ a: 'other', unknown: 'x' }, {})).toEqual({ a: 'other', unknown: 'x' })
})

test('warns about a required matrix without a fixed row or column and about rules that read a hidden row', () => {
  const field = { kind: 'field', typeVersion: 1, layout: { span: 12 } } as const
  const node = (props: FieldNode['props'], required?: string): FieldNode => ({ ...field, id: 'nd_01', type: 'core-fields/matrix', key: 'care', props,
    ...(required !== undefined && { logic: { required } }) })
  const other = (logic: NonNullable<FieldNode['logic']>, label = 'Plain'): FieldNode => ({ ...field, id: 'nd_02', type: 'core-fields/text', key: 'note', props: {},
    label: { en: label }, logic })
  const codes = (matrix: FieldNode, second: FieldNode) => matrixField.check?.(matrix,
    { pages: [], variables: [], nodes: { nd_01: matrix, nd_02: second } } as unknown as FormSchema).map(({ code, path }) => [code, path.slice(2)])
  const always = other({ visible: 'true' })
  const onlyConditional = { ...conditional, rows: conditional.rows.slice(1) }
  expect(codes(node(conditional, 'true'), always)).toEqual([])
  expect(codes(node(onlyConditional), always)).toEqual([])
  expect(codes(node(onlyConditional, 'children > 0'), always)).toEqual([['core-fields.matrix_required_hidden', ['props', 'rows']]])
  const read = [['core-fields.matrix_hidden_row_read', ['props', 'rows', 1, 'visible']]]
  for (const visible of ['care["b"] == "x"', "care['b'] == 'x'", 'care.b == "x"', '$item.care["b"] == "x"']) {
    expect(codes(node(conditional), other({ visible })), visible).toEqual(read)
  }
  for (const visible of ['care["a"] == "x"', 'daycare["b"] == "x"', 'other.b == "x"']) {
    expect(codes(node(conditional), other({ visible })), visible).toEqual([])
  }
  expect(codes(node(conditional), other({ visible: 'true' }, 'Ask care.b first'))).toEqual([])
})
