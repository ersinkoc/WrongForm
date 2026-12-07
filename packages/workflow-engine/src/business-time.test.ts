import { expect, test } from 'vitest'
import { addBusinessDuration } from './business-time.js'
import { durationMilliseconds } from './duration.js'

test('converts elapsed durations without consulting a clock', () => {
  expect(durationMilliseconds('P2D')).toBe(durationMilliseconds('PT48H'))
  expect(durationMilliseconds('P1W')).toBe(604_800_000)
  expect(durationMilliseconds('P1DT2H3M4.125S')).toBe(93_784_125)
  expect(durationMilliseconds('PT0S')).toBe(0)
  for (const invalid of ['P', 'PT', 'P2DT', 'P1Y', 'P1M', '-PT2H', 'P1W1D', 'PT0.0001S', 'PT99999999999H', 'PT1H\n']) {
    expect(() => durationMilliseconds(invalid), invalid).toThrow(RangeError)
  }
})

const weekdays = { timezone: 'Europe/Tallinn', days: [1, 2, 3, 4, 5], from: '09:00', to: '18:00' }

test('carries time from Friday to Monday and skips a local holiday', () => {
  const friday = '2026-03-20T15:30:00Z'
  expect(addBusinessDuration(friday, 'PT8H', weekdays)).toBe('2026-03-23T14:30:00.000Z')
  expect(addBusinessDuration(friday, 'PT8H', { ...weekdays, holidays: ['2026-03-23'] })).toBe('2026-03-24T14:30:00.000Z')
  expect(addBusinessDuration(friday, 'PT0S', weekdays)).toBe('2026-03-20T15:30:00.000Z')
  expect(addBusinessDuration(friday, 'PT30M', weekdays)).toBe('2026-03-20T16:00:00.000Z')
  expect(addBusinessDuration('2026-03-23T07:00:00+02:00', 'PT1H', weekdays)).toBe('2026-03-23T08:00:00.000Z')
})

test('applies daylight-saving offsets and elapsed working time', () => {
  expect(addBusinessDuration('2026-03-27T15:30:00Z', 'PT2H', weekdays)).toBe('2026-03-30T07:30:00.000Z')
  const sunday = { timezone: 'America/New_York', days: [7], from: '01:00', to: '04:00' }
  expect(addBusinessDuration('2026-03-08T05:00:00Z', 'PT2H', sunday)).toBe('2026-03-08T08:00:00.000Z')
  expect(addBusinessDuration('2026-11-01T04:00:00Z', 'PT2H', sunday)).toBe('2026-11-01T07:00:00.000Z')
  expect(addBusinessDuration('2026-03-08T05:00:00Z', 'PT15M', { ...sunday, from: '02:30' })).toBe('2026-03-08T07:45:00.000Z')
  const halfHour = { timezone: 'Asia/Kolkata', days: [7], from: '01:00', to: '04:00' }
  expect(addBusinessDuration('2026-03-07T18:30:00Z', 'PT1H', halfHour)).toBe('2026-03-07T20:30:00.000Z')
})

test('rejects invalid instants and invalid working calendars', () => {
  const timestamp = '2026-03-20T15:30:00Z'
  for (const invalid of ['2026-03-20', '2026-03-20T15:30:00', '2026-02-31T12:00:00Z', '2026-03-20T24:00:00Z', '2026-03-20T15:30:00Z\n']) {
    expect(() => addBusinessDuration(invalid, 'PT1H', weekdays), invalid).toThrow(RangeError)
  }
  for (const calendar of [{ days: [] }, { days: [0] }, { from: '09:60' }, { from: '09:00\n' }, { to: '08:00' },
    { timezone: 'Invalid/Area' }, { holidays: ['2026-02-30'] }]) {
    expect(() => addBusinessDuration(timestamp, 'PT1H', { ...weekdays, ...calendar })).toThrow(RangeError)
  }
})
