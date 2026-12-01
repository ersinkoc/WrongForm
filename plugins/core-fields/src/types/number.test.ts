import { expect, test } from 'vitest'
import { numberField } from './number.js'

const context = { locale: 'en', now: '2026-12-01T10:00:00Z', path: [], expressionProps: {} }

test('requires finite numbers and makes bounds, increments and decimal precision independent', () => {
  const props = numberField.propsSchema.parse({ min: 0.1, max: 1, step: 0.2, decimals: 1, unit: 'kg' })
  const value = numberField.kind === 'field' ? numberField.valueSchema(props) : expect.unreachable('Expected a number field')
  expect(value.safeParse('0.3').success).toBe(false)
  expect(value.safeParse(Infinity).success).toBe(false)
  expect(value.safeParse(NaN).success).toBe(false)
  expect(value.safeParse(0).success).toBe(true)
  expect(numberField.isEmpty?.(0, props)).toBe(false)
  expect(numberField.validate?.(0.1, props, context)).toEqual([])
  expect(numberField.validate?.(0.1 + 0.2, props, context)).toEqual([])
  expect(numberField.validate?.(0.25, props, context)).toMatchObject([
    { code: 'core-fields.number_step' }, { code: 'core-fields.number_decimals' },
  ])
  expect(numberField.validate?.(0, props, context)).toContainEqual(expect.objectContaining({ code: 'core-fields.number_min' }))
  expect(numberField.validate?.(1.1, props, context)).toEqual([expect.objectContaining({ code: 'core-fields.number_max' })])
  expect(numberField.validate?.(0.3, numberField.propsSchema.parse({ max: 0.3 }), context)).toEqual([])
  expect(numberField.validate?.(0.25, numberField.propsSchema.parse({ step: 0.25 }), context)).toEqual([])
  expect(numberField.propsSchema.safeParse({ min: 1, max: 0 }).success).toBe(false)
  expect(numberField.propsSchema.safeParse({ step: 0 }).success).toBe(false)
  expect(numberField.propsSchema.safeParse({ decimals: 16 }).success).toBe(false)
  expect(numberField.export?.cells(1.2, props, 'en')).toEqual([1.2])
  expect(numberField.export?.cells(undefined, props, 'en')).toEqual([null])
})
