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
  expect(matrixField.export?.cells({ 'row-1': 'column-2' }, props, 'en')).toEqual(['{"row-1":"column-2"}'])
})
