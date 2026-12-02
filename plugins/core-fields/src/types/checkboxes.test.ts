import { expect, test } from 'vitest'
import { checkboxesField } from './checkboxes.js'

const options = [
  { value: 'morning', label: { en: 'Morning' } },
  { value: 'evening', label: { en: 'Evening' } },
  { value: 'weekend', label: { en: 'Weekend' } },
]
const context = { locale: 'en', now: '2026-01-01T00:00:00.000Z', path: [], expressionProps: {} }

test('preserves the selected values in order and exports them as a JSON list', () => {
  const props = checkboxesField.propsSchema.parse({ options, minSelected: 2, maxSelected: 2 })
  expect(checkboxesField.valueSchema?.(props).safeParse(['evening', 'morning'])).toMatchObject({
    success: true, data: ['evening', 'morning'],
  })
  expect(checkboxesField.valueSchema?.(props).safeParse(['morning', 'morning']).success).toBe(false)
  expect(checkboxesField.valueSchema?.(props).safeParse(['unknown']).success).toBe(false)
  expect(checkboxesField.export?.cells(['evening', 'morning'], props, 'en')).toEqual(['["evening","morning"]'])
  expect(checkboxesField.isEmpty?.([], props)).toBe(true)
})

test('validates minimum and maximum selections against the configured list', () => {
  const props = checkboxesField.propsSchema.parse({ options, minSelected: 2, maxSelected: 2 })
  expect(checkboxesField.validate?.(['morning'], props, context)).toMatchObject([{ code: 'core-fields.choices_min' }])
  expect(checkboxesField.validate?.(['morning', 'evening'], props, context)).toEqual([])
  expect(checkboxesField.validate?.(['morning', 'evening', 'weekend'], props, context)).toMatchObject([{ code: 'core-fields.choices_max' }])
  expect(checkboxesField.propsSchema.safeParse({ options, minSelected: 3, maxSelected: 2 }).success).toBe(false)
  expect(checkboxesField.propsSchema.safeParse({ options, minSelected: 4 }).success).toBe(false)
})
