import { expect, test } from 'vitest'
import { printDate, printDateRange } from './calendar.js'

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
