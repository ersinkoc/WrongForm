import type { FieldNode } from '@wrongform/plugin-sdk/client'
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
