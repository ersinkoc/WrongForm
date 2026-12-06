import { expect, test } from 'vitest'
import { calendarDateFormatter } from './calendar-format.js'

test('calendar summaries use an explicit Gregorian calendar and a stable language fallback', () => {
  const date = new Date('2024-02-29T00:00:00Z')
  expect(calendarDateFormatter('TR').format(date)).toBe('29 Şub 2024')
  expect(calendarDateFormatter('th-TH-u-ca-buddhist').resolvedOptions()).toMatchObject({ calendar: 'gregory', timeZone: 'UTC' })
  for (const locale of ['x-kiosk', 'zz', '']) expect(calendarDateFormatter(locale).format(date)).toBe('Feb 29, 2024')
})
