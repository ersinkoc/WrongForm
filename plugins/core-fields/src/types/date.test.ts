import { expect, test } from 'vitest'
import { dateField } from './date.js'

const context = { locale: 'en', now: '2026-03-01T22:00:00.000Z', path: [], expressionProps: {} }

test('preserves canonical date-only answers, including leap day and dates before year 100', () => {
  const props = dateField.propsSchema.parse({})
  const schema = dateField.valueSchema?.(props)
  for (const date of ['2024-02-29', '0001-01-01', '0099-12-31', '9999-12-31']) {
    expect(schema?.safeParse(date)).toMatchObject({ success: true, data: date })
  }
  for (const date of ['2026-02-29', '0000-01-01', '2026-03-01T00:00:00Z']) {
    expect(schema?.safeParse(date).success).toBe(false)
  }
  expect(dateField.export?.cells('2024-02-29', props, 'en')).toEqual(['2024-02-29'])
})

test('enforces the configured Saturday and Sunday restriction against the ISO day', () => {
  const props = dateField.propsSchema.parse({ disableWeekends: true })
  expect(dateField.validate?.('2026-03-06', props, context)).toEqual([])
  for (const day of ['2026-03-07', '2026-03-08']) {
    expect(dateField.validate?.(day, props, context)).toMatchObject([{ code: 'core-fields.weekend' }])
  }
  expect(dateField.validate?.('2026-03-08', dateField.propsSchema.parse({}), context)).toEqual([])
})

test('uses inclusive dynamic bounds and leaves a missing result unbounded', () => {
  const props = dateField.propsSchema.parse({ min: '$today', max: 'deadline' })
  expect(dateField.propsSchema.toJSONSchema()).toMatchObject({
    properties: { min: { type: 'string', 'x-wrongform-ui': 'expression' } },
  })
  const validate = (date: string, expressionProps: Record<string, string | null>) => dateField.validate?.(date, props, { ...context, expressionProps })
  const bounds = { min: '2026-03-06', max: '2026-03-10' }
  expect(validate('2026-03-06', bounds)).toEqual([])
  expect(validate('2026-03-10', bounds)).toEqual([])
  expect(validate('2026-03-05', bounds)).toMatchObject([{ code: 'core-fields.date_too_early' }])
  expect(validate('2026-03-11', bounds)).toMatchObject([{ code: 'core-fields.date_too_late' }])
  expect(validate('2026-03-11', { min: bounds.min, max: null })).toEqual([])
  expect(validate('2026-03-06', { min: bounds.max, max: bounds.min })).toMatchObject([{ code: 'core-fields.date_range_reversed' }])
})
