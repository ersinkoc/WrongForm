import { expect, test } from 'vitest'
import { printDate, printDateRange, printDateTime } from './calendar.js'

test('prints the stored Gregorian day in the response language', () => {
  expect(printDate('2024-02-29', 'tr')).toBe('29 Şub 2024')
  expect(printDate('2024-02-29', 'en-US')).toBe('Feb 29, 2024')
  expect(printDate('0035-02-28', 'tr')).toBe('28 Şub 35')
})

test('uses the same localized range as the date picker, including same-day ranges', () => {
  expect(printDateRange({ start: '2024-02-28', end: '2024-03-01' }, 'tr')?.replace(/\s+/gu, ' ')).toBe('28 Şub – 1 Mar 2024')
  expect(printDateRange({ start: '2024-02-29', end: '2024-02-29' }, 'en-US')).toBe('Feb 29, 2024')
})

test('returns control to the existing print path for missing or invalid values', () => {
  expect(printDate(undefined, 'tr')).toBeUndefined()
  expect(printDate('2023-02-29', 'tr')).toBeUndefined()
  expect(printDateRange({ start: '2026-03-03', end: '2026-02-01' }, 'tr')).toBeUndefined()
  expect(printDateRange({ start: '2026-02-01' }, 'tr')).toBeUndefined()
})

test('prints the published time zone across midnight and labels respondent-mode instants in UTC', () => {
  expect(printDateTime('2026-03-16T22:15:12Z', { timezone: 'Europe/Istanbul' }, 'tr'))
    .toMatch(/^17 Mar 2026.*01:15:12 GMT\+3$/u)
  expect(printDateTime('2026-03-16T22:15:12Z', { timezone: 'respondent' }, 'tr'))
    .toMatch(/^16 Mar 2026.*22:15:12 UTC$/u)
  expect(printDateTime('2026-03-16T22:15', { timezone: 'respondent' }, 'tr')).toBeUndefined()
})

test('distinguishes the repeated fall-back hour and formats unsupported languages in English', () => {
  const props = { timezone: 'America/New_York' }
  expect(printDateTime('2026-11-01T05:30:07Z', props, 'x-desk')?.replace(/\s+/gu, ' '))
    .toMatch(/^Nov 1, 2026, 01:30:07 AM GMT-4$/u)
  expect(printDateTime('2026-11-01T06:30:07Z', props, 'en-US')?.replace(/\s+/gu, ' '))
    .toMatch(/^Nov 1, 2026, 01:30:07 AM GMT-5$/u)
})
