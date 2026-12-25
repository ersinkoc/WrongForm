import type { FieldNode } from '@wrongform/plugin-sdk/client'
import { expect, test } from 'vitest'
import { printMatrixCells, printMatrixDual } from '../print/matrix-cells.js'
import { matrixDualField, matrixNumberField, matrixTextField } from './matrix-cells.js'

const number = matrixNumberField.propsSchema.parse({
  rows: [{ value: 'apples', label: { en: 'Apples', tr: 'Elma' }, required: true, min: 1, max: 9, decimals: 1, unit: 'kg' },
    { value: 'pears', label: { en: 'Pears' }, visible: 'extra' }],
  columns: [{ value: 'jan', label: { en: 'January', tr: 'Ocak' } }, { value: 'feb', label: { en: 'February' }, visible: 'late' }],
})
const dual = matrixDualField.propsSchema.parse({
  rows: [{ value: 'price', label: { en: 'Price' } }, { value: 'speed', label: { en: 'Speed' } }],
  firstColumns: [{ value: 'low', label: { en: 'Low' } }], secondColumns: [{ value: 'good', label: { en: 'Good' } }],
})
const context = (pears = true, feb = true) => ({ locale: 'en', now: '2026-12-25T10:00:00Z', path: [],
  expressionProps: { 'rows.1.visible': pears, 'columns.1.visible': feb } })
const node: FieldNode = { id: 'nd_01', kind: 'field', type: 'core-fields/matrix-number', typeVersion: 1, key: 'fruit', layout: { span: 12 }, label: { en: 'Fruit' }, props: {} }
const print = { locale: 'tr', defaultLocale: 'en', showEmpty: false, expressionProps: context().expressionProps }

test('validates row and column settings', () => {
  const label = { en: 'A' }
  const columns = [{ value: 'a', label }]
  const accepts = (props: unknown) => matrixNumberField.propsSchema.safeParse(props).success
  expect(accepts({})).toBe(true)
  for (const props of [{ rows: [] }, { columns: [] }, { columns: [...columns, ...columns] }, { columns: [{ value: 'a.b', label }] },
    { rows: [{ value: 'a', label, min: 2, max: 1 }] }, { layout: 'sideways' }]) expect(accepts(props), JSON.stringify(props)).toBe(false)
})

test('keeps answered cells and rejects unknown keys and other types', () => {
  expect(matrixNumberField.normalize?.({ pears: { feb: 2, jan: null }, apples: { feb: 0, jan: 1 } }, number)).toEqual({ apples: { jan: 1, feb: 0 }, pears: { feb: 2 } })
  expect(matrixNumberField.normalize?.({ apples: { jan: null }, pears: {} }, number)).toBeNull()
  const text = matrixTextField.propsSchema.parse({})
  expect(matrixTextField.normalize?.({ 'row-1': { 'column-1': ' ', 'column-2': 'a\nb' } }, text)).toEqual({ 'row-1': { 'column-2': 'a b' } })
  const accepts = (value: unknown) => matrixNumberField.valueSchema(number).safeParse(matrixNumberField.normalize?.(value, number)).success
  expect(accepts({ apples: { jan: 2 } })).toBe(true)
  for (const value of [{ other: { jan: 1 } }, { apples: { mar: 1 } }, { apples: { jan: '2' } }, { apples: { jan: Infinity } }]) expect(accepts(value)).toBe(false)
  expect(matrixTextField.valueSchema(text).safeParse(matrixTextField.normalize?.({ 'row-1': { 'column-1': 3 } }, text)).success).toBe(false)
})

test('requires and limits the visible cells and drops hidden ones', () => {
  const issues = (value: Record<string, Record<string, number>> | null, ...shown: boolean[]) =>
    matrixNumberField.validate?.(value as Record<string, Record<string, number>>, number, context(...shown))
  expect(issues(null, false, false)).toEqual([{ code: 'core-fields.cell_required', path: ['apples', 'jan'],
    message: { en: 'Apples · January: Enter an answer.', tr: 'Elma · Ocak: Bir yanıt gir.' } }])
  expect(issues(null)?.map(issue => issue.path)).toEqual([['apples', 'jan'], ['apples', 'feb']])
  expect(issues({ apples: { jan: 0, feb: 9.25 }, pears: { jan: 99 } })?.map(({ code, path }) => [code, path])).toEqual([
    ['core-fields.number_min', ['apples', 'jan']], ['core-fields.number_max', ['apples', 'feb']], ['core-fields.number_decimals', ['apples', 'feb']]])
  const resolve = (...shown: boolean[]) => matrixNumberField.resolveValue?.({ apples: { feb: 2 }, pears: { jan: 3 } }, number, context(...shown).expressionProps)
  expect(resolve(true, true)).toEqual({ apples: { feb: 2 }, pears: { jan: 3 } })
  expect(resolve(true, false)).toEqual({ pears: { jan: 3 } })
  expect(resolve(false, false)).toBeNull()
})

test('exports a column for each cell and prints the columns side by side', () => {
  expect(matrixNumberField.export?.columns(node, number).map(column => [column.suffix, column.label.en])).toEqual([
    ['cell.apples.jan', 'Fruit · Apples · January'], ['cell.apples.feb', 'Fruit · Apples · February'],
    ['cell.pears.jan', 'Fruit · Pears · January'], ['cell.pears.feb', 'Fruit · Pears · February']])
  const value = { apples: { jan: 2.5 }, pears: { feb: 0 } }
  expect(matrixNumberField.export?.cells(value, number, 'en')).toEqual([2.5, null, null, 0])
  expect(printMatrixCells(value, number, print)).toEqual({ columns: ['Ocak', 'February'], rows: [{ label: 'Elma', values: ['2,5 kg', ''] }, { label: 'Pears', values: ['', '0'] }] })
  expect(printMatrixCells(undefined, number, print)).toBeNull()
  expect(printMatrixCells(undefined, number, { ...print, showEmpty: true, expressionProps: {} })).toEqual({ columns: ['Ocak'], rows: [{ label: 'Elma', values: [''] }] })
})

test('keeps the two scales apart and asks for both', () => {
  const accepts = (value: unknown) => matrixDualField.valueSchema(dual).safeParse(matrixDualField.normalize?.(value, dual)).success
  expect(accepts({ price: { first: 'low', second: 'good' } })).toBe(true)
  for (const value of [{ price: { first: 'good' } }, { price: { second: 'low' } }, { price: { third: 'low' } }, { other: { first: 'low' } }]) expect(accepts(value)).toBe(false)
  expect(matrixDualField.normalize?.({ price: { first: null }, speed: {} }, dual)).toBeNull()
  expect(matrixDualField.validate?.({ price: { first: 'low' } }, dual, context())).toEqual([{ code: 'core-fields.scale_required', path: ['price', 'second'],
    message: { en: 'Price · Satisfaction: Answer both scales.', tr: 'Price · Memnuniyet: İki ölçeği de yanıtla.' } }])
  expect(matrixDualField.validate?.({ price: { first: 'low', second: 'good' } }, dual, context())).toEqual([])
  expect(matrixDualField.export?.columns(node, dual).map(column => column.suffix)).toEqual(['cell.price.first', 'cell.price.second', 'cell.speed.first', 'cell.speed.second'])
  expect(matrixDualField.export?.cells({ speed: { first: 'low', second: 'good' } }, dual, 'en')).toEqual([null, null, 'low', 'good'])
  expect(printMatrixDual({ speed: { first: 'low', second: 'good' } }, dual, print)).toEqual({ columns: ['Önem', 'Memnuniyet'], rows: [{ label: 'Speed', values: ['Low', 'Good'] }] })
})
