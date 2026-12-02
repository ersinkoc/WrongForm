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
