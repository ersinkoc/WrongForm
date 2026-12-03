import { expect, test } from 'vitest'
import { multiselectField } from './multiselect.js'

test('uses the same bounded multiple-choice contract without layout props', () => {
  const props = multiselectField.propsSchema.parse({ minSelected: 1, maxSelected: 1 })
  const values = multiselectField.valueSchema?.(props)
  expect(values?.safeParse(['option-2'])).toMatchObject({ success: true, data: ['option-2'] })
  expect(values?.safeParse(['option-2', 'option-2']).success).toBe(false)
  expect(values?.safeParse(['custom']).success).toBe(false)
  expect(multiselectField.propsSchema.safeParse({ minSelected: 2, maxSelected: 1 }).success).toBe(false)
  expect(multiselectField.propsSchema.safeParse({ columns: 2 }).success).toBe(false)
})

test('applies configured counts and distinct values to dataset choices', () => {
  const optionsSource = { kind: 'dataset', datasetKey: 'offices', valueColumn: 'code', labelColumn: 'city' }
  const props = multiselectField.propsSchema.parse({ optionsSource, minSelected: 3, maxSelected: 4 })
  const values = multiselectField.valueSchema?.(props)
  expect(values?.safeParse(['01', '02', '03']).success).toBe(true)
  expect(values?.safeParse(['01', '01', '03']).success).toBe(false)
  expect(multiselectField.propsSchema.safeParse({ optionsSource, minSelected: 5, maxSelected: 4 }).success).toBe(false)
})
