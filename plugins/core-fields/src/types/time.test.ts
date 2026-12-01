import { expect, test } from 'vitest'
import { timeField } from './time.js'

test('stores canonical 24-hour times and rejects malformed values or inverted bounds', () => {
  const props = timeField.propsSchema.parse({ min: '08:05', max: '18:05', stepMinutes: 15 })
  expect(timeField.valueSchema?.(props).safeParse('00:00').success).toBe(true)
  expect(timeField.valueSchema?.(props).safeParse('23:59').success).toBe(true)
  for (const invalid of ['24:00', '13:60', '9:30', '12:00:00']) {
    expect(timeField.valueSchema?.(props).safeParse(invalid).success).toBe(false)
  }
  expect(timeField.propsSchema.safeParse({ min: '18:00', max: '08:00' }).success).toBe(false)
  expect(timeField.propsSchema.safeParse({ stepMinutes: 1.5 }).success).toBe(false)
  expect(timeField.normalize?.(' 08:05 ', props)).toBe('08:05')
})

test('validates inclusive time boundaries and applies minute increments from the lower bound', () => {
  const props = timeField.propsSchema.parse({ min: '08:05', max: '09:05', stepMinutes: 15 })
  const context = { locale: 'en', now: '2026-01-01T00:00:00.000Z', path: [], expressionProps: {} }
  expect(timeField.validate?.('08:05', props, context)).toEqual([])
  expect(timeField.validate?.('09:05', props, context)).toEqual([])
  expect(timeField.validate?.('08:10', props, context)).toEqual([expect.objectContaining({ code: 'core-fields.time_step' })])
  expect(timeField.validate?.('07:50', props, context)).toEqual([expect.objectContaining({ code: 'core-fields.time_min' })])
  expect(timeField.validate?.('09:20', props, context)).toEqual([expect.objectContaining({ code: 'core-fields.time_max' })])
  expect(timeField.validate?.('00:30', { stepMinutes: 30 }, context)).toEqual([])
  expect(timeField.export?.cells('08:05', props, 'en')).toEqual(['08:05'])
})
