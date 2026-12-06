import { expect, test } from 'vitest'
import { checkboxesField } from '../types/checkboxes.js'
import { printCheckboxes } from './checkboxes.js'

const review = { value: 'review', label: { en: 'Review' } }
const options = [{ value: 'passed', label: { tr: 'Uygun' } }, review]
const props = checkboxesField.propsSchema.parse({ options })
const context = { locale: 'tr', defaultLocale: 'en', showEmpty: false, showAllOptions: true }

test('marks only stored selections and follows the effective choice order and language', () => {
  expect(printCheckboxes(['review', 'unknown'], props, context)).toEqual({ items: [
    { label: 'Uygun', checked: false }, { label: 'Review', checked: true },
  ] })
  expect(printCheckboxes(['review'], props, { ...context, options: [review] })).toEqual({ items: [{ label: 'Review', checked: true }] })
})

test('uses the ordinary print path with a disabled switch or unavailable dynamic options', () => {
  expect(printCheckboxes(['review'], props, { ...context, showAllOptions: false })).toBeUndefined()
  expect(printCheckboxes(['review'], props, { ...context, options: [] })).toBeUndefined()
  const dynamic = checkboxesField.propsSchema.parse({ optionsSource: {
    kind: 'dataset', datasetKey: 'example', valueColumn: 'code', labelColumn: 'label',
  } })
  expect(printCheckboxes(['review'], dynamic, context)).toBeUndefined()
})

test('applies the empty-field setting to unanswered lists', () => {
  expect(printCheckboxes(undefined, props, context)).toBeNull()
  expect(printCheckboxes([], props, { ...context, showEmpty: true })).toEqual({ items: [
    { label: 'Uygun', checked: false }, { label: 'Review', checked: false },
  ] })
})
