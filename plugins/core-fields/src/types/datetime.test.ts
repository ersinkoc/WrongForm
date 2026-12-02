import { expect, test } from 'vitest'
import { dateTimeField, resolveTimeZone } from './datetime.js'
import { dateTimeChoices, readWallTime } from '../date-time-value.js'

test('stores whole seconds in UTC and validates the configured IANA zone', () => {
  const props = dateTimeField.propsSchema.parse({ timezone: 'Europe/Istanbul' })
  expect(dateTimeField.propsSchema.parse({})).toEqual({ timezone: 'respondent' })
  expect(dateTimeField.propsSchema.safeParse({ timezone: '+03:00' }).success).toBe(false)
  expect(dateTimeField.propsSchema.safeParse({ timezone: 'unknown/location' }).success).toBe(false)
  expect(resolveTimeZone('Europe/Istanbul')).toBe('Europe/Istanbul')
  expect(dateTimeField.propsSchema.toJSONSchema()).toMatchObject({
    properties: { timezone: { type: 'string', 'x-wrongform-ui': 'timezone', default: 'respondent' } },
  })
  const schema = dateTimeField.valueSchema?.(props)
  expect(schema?.safeParse('2026-03-16T12:15:00Z').success).toBe(true)
  expect(schema?.safeParse('2026-03-16T12:15').success).toBe(false)
  expect(schema?.safeParse('2026-03-16T12:15:00+03:00').success).toBe(false)
  expect(schema?.safeParse('2026-02-29T12:15:00Z').success).toBe(false)
})

test('uses the selected zone and preserves partial local inputs', () => {
  expect(dateTimeChoices('2026-03-16', '15:15', 'Europe/Istanbul')).toEqual([
    { offset: '+03:00', value: '2026-03-16T12:15:00Z' },
  ])
  expect(readWallTime('2026-03-16T12:15:00Z', 'Europe/Istanbul')).toEqual({ date: '2026-03-16', time: '15:15', offset: '+03:00' })
  expect(readWallTime('2026-03-16T', 'Europe/Istanbul')).toEqual({ date: '2026-03-16', time: '' })
  expect(readWallTime('T15:15', 'Europe/Istanbul')).toEqual({ date: null, time: '15:15' })
  expect(dateTimeChoices('2026-03-16', '', 'Europe/Istanbul')).toEqual([])
})

test('distinguishes skipped and repeated wall times and works for years before 100', () => {
  expect(dateTimeChoices('2026-03-08', '02:30', 'America/New_York')).toEqual([])
  expect(dateTimeChoices('2026-11-01', '01:30', 'America/New_York')).toEqual([
    { offset: '-04:00', value: '2026-11-01T05:30:00Z' },
    { offset: '-05:00', value: '2026-11-01T06:30:00Z' },
  ])
  expect(dateTimeChoices('0005-01-03', '10:00', 'UTC')).toEqual([{ offset: '+00:00', value: '0005-01-03T10:00:00Z' }])
})
