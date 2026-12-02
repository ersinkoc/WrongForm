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
