import { expect, test } from 'vitest'
import { ratingField } from './rating.js'
import { scaleField } from './scale.js'

test('validates rating bounds and keeps the score numeric', () => {
  const props = ratingField.propsSchema.parse({ max: 7, icon: 'heart' })
  if (ratingField.kind !== 'field') expect.unreachable('Expected a rating field')
  const values = ratingField.valueSchema(props)
  expect(values.safeParse(1).success).toBe(true)
  expect(values.safeParse(7).success).toBe(true)
  for (const invalid of [0, 7.5, 8, '4']) expect(values.safeParse(invalid).success).toBe(false)
  expect(ratingField.propsSchema.parse({})).toEqual({ max: 5, icon: 'star' })
  expect(ratingField.propsSchema.safeParse({ max: 11 }).success).toBe(false)
  expect(ratingField.export?.cells(7, props, 'en')).toEqual([7])
})

test('accepts zero and signed scale values inside an inclusive safe integer range', () => {
  const props = scaleField.propsSchema.parse({ min: -2, max: 2, minLabel: { tr: 'Düşük' }, maxLabel: { tr: 'Yüksek' } })
  if (scaleField.kind !== 'field') expect.unreachable('Expected a scale field')
  const values = scaleField.valueSchema(props)
  for (const valid of [-2, 0, 2]) expect(values.safeParse(valid).success).toBe(true)
  for (const invalid of [-3, 0.1, 3, Infinity]) expect(values.safeParse(invalid).success).toBe(false)
  expect(scaleField.isEmpty?.(0, props)).toBe(false)
  expect(scaleField.export?.cells(0, props, 'en')).toEqual([0])
  expect(scaleField.propsSchema.safeParse({ min: 2, max: 1 }).success).toBe(false)
  expect(scaleField.propsSchema.safeParse({ min: Number.MIN_SAFE_INTEGER - 1 }).success).toBe(false)
})
