import { expect, test } from 'vitest'
import { matrixField } from '../types/matrix.js'
import { printMatrix } from './matrix.js'

const context = { locale: 'tr', defaultLocale: 'en', showEmpty: false }
const props = matrixField.propsSchema.parse({ rows: [
  { value: 'r2', label: { en: 'Safety', tr: 'Güvenlik' } }, { value: 'r1', label: { en: 'Access' } },
], columns: [
  { value: 'done', label: { tr: 'Tamam' } }, { value: 'review', label: { en: 'Review' } },
] })

test('prints single choices with publication labels and optionally includes unanswered rows', () => {
  expect(printMatrix({ r1: 'review' }, props, context)).toEqual({ rows: [{ label: 'Access', values: ['Review'] }] })
  expect(printMatrix({ r1: 'review' }, props, { ...context, showEmpty: true })).toEqual({ rows: [
    { label: 'Güvenlik', values: [] }, { label: 'Access', values: ['Review'] },
  ] })
  expect(printMatrix(undefined, props, context)).toBeNull()
})

test('orders multiple selections by the publication and removes unknown or invalid answers', () => {
  expect(printMatrix({ r1: 'done', r2: ['review', 'unknown', 'done', 'review'], unknown: ['done'] }, { ...props, multiple: true }, context))
    .toEqual({ rows: [{ label: 'Güvenlik', values: ['Tamam', 'Review'] }] })
})

test('leaves a hidden row out when unanswered rows are printed', () => {
  const conditional = { ...props, rows: props.rows.map((row, index) => index === 0 ? { ...row, visible: 'site' } : row) }
  const print = (visible: boolean) => printMatrix({ r1: 'done' }, conditional, { ...context, showEmpty: true, expressionProps: { 'rows.0.visible': visible } })
  expect(print(false)?.rows.map(row => row.label)).toEqual(['Access'])
  expect(print(true)?.rows.map(row => row.label)).toEqual(['Güvenlik', 'Access'])
})
