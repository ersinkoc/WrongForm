import kairos from '@oxog/kairos'
import { TimezoneManager } from '@oxog/kairos/plugins/timezone/timezone'
import { expect, test } from 'vitest'

test('calendar day arithmetic handles leap days and year boundaries', () => {
  const leapDay = kairos('2024-02-28').add(1, 'day')
  expect(leapDay.format('YYYY-MM-DD')).toBe('2024-02-29')
  expect(leapDay.add(1, 'day').format('YYYY-MM-DD')).toBe('2024-03-01')
  expect(kairos('2025-01-01').subtract(1, 'day').format('YYYY-MM-DD')).toBe('2024-12-31')
})

test('IANA offsets reflect daylight saving time using the getTimezoneOffset sign', () => {
  const winter = new Date('2026-01-12T12:00:00Z')
  const summer = new Date('2026-07-12T12:00:00Z')
  expect(TimezoneManager.getOffset(winter, 'Europe/Tallinn')).toBe(-120)
  expect(TimezoneManager.getOffset(summer, 'Europe/Tallinn')).toBe(-180)
  expect(TimezoneManager.getOffset(winter, 'America/New_York')).toBe(300)
  expect(TimezoneManager.getOffset(summer, 'America/New_York')).toBe(240)
})

test('conversion projects a wall clock time that crosses the date boundary', () => {
  const instant = new Date('2026-07-12T22:00:00Z')
  const wallClock = TimezoneManager.convertToTimezone(instant, 'Europe/Tallinn')
  expect(wallClock.getDate()).toBe(13)
  expect(wallClock.getHours()).toBe(1)
})

test('date-only values use local midnight and reject invalid calendar days', () => {
  const localDate = kairos('2026-01-12')
  expect(localDate.valueOf()).toBe(new Date(2026, 0, 12).getTime())
  expect(localDate.format('YYYY-MM-DD')).toBe('2026-01-12')
  expect(kairos('2026-02-29').isValid()).toBe(false)
})
