import { expect, test } from 'vitest'
import { dateRangeField } from './daterange.js'

const context = { locale: 'en', now: '2026-03-01T22:00:00.000Z', path: [], expressionProps: {} }

test('keeps canonical ordered dates and uses inclusive UTC day boundaries', () => {
  const props = dateRangeField.propsSchema.parse({ minDays: 2, maxDays: 3 })
  expect(dateRangeField.propsSchema.safeParse({ minDays: 3, maxDays: 2 }).success).toBe(false)
  const schema = dateRangeField.valueSchema?.(props)
  const range = { start: '2024-02-28', end: '2024-03-01' }
  expect(schema?.safeParse(range)).toMatchObject({ success: true, data: range })
  expect(schema?.safeParse({ start: range.end, end: range.start }).success).toBe(false)
  expect(schema?.safeParse({ ...range, end: '2024-02-30' }).success).toBe(false)
  expect(dateRangeField.validate?.(range, props, context)).toEqual([])
  expect(dateRangeField.validate?.({ ...range, end: '2024-03-02' }, props, context)).toEqual([])
  expect(dateRangeField.validate?.({ ...range, end: '2024-02-29' }, props, context)).toMatchObject([{ code: 'core-fields.range_too_short' }])
  expect(dateRangeField.validate?.({ ...range, end: '2024-03-03' }, props, context)).toMatchObject([{ code: 'core-fields.range_too_long' }])
  const same = { start: '2024-03-10', end: '2024-03-10' }
  const zero = dateRangeField.propsSchema.parse({ maxDays: 0 })
  expect(dateRangeField.valueSchema?.(zero).safeParse(same).success).toBe(true)
  expect(dateRangeField.validate?.(same, zero, context)).toEqual([])
  expect(dateRangeField.export?.cells(range, props, 'en')).toEqual(['2024-02-28 – 2024-03-01'])
})
