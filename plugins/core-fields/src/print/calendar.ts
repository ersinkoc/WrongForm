import kairos from '@oxog/kairos'
import { calendarDateFormatter, formattingLocale } from '@wrongform/plugin-sdk/client'
import { calendarDateSchema } from '../types/date.js'
import { calendarRangeSchema } from '../types/daterange.js'
import { instantSchema } from '../types/datetime.js'
import type { DateTimeProps } from '../types/datetime.js'

export function printDate(value: unknown, locale: string): string | undefined {
  const date = calendarDateSchema.safeParse(value).data
  if (date) return calendarDateFormatter(locale).format(kairos.utc(date).toDate())
}

export function printDateRange(value: unknown, locale: string): string | undefined {
  const range = calendarRangeSchema.safeParse(value).data
  if (range) return calendarDateFormatter(locale).formatRange(kairos.utc(range.start).toDate(), kairos.utc(range.end).toDate())
}

export function printDateTime(value: unknown, { timezone }: DateTimeProps, locale: string): string | undefined {
  const saved = instantSchema.safeParse(value).data
  if (!saved) return
  const timeZone = timezone === 'respondent' ? 'UTC' : timezone
  const formatter = new Intl.DateTimeFormat([formattingLocale(locale), 'en'], {
    timeZone, calendar: 'gregory', year: 'numeric', month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'shortOffset',
  })
  return formatter.formatToParts(kairos.utc(saved).toDate())
    .map(part => part.type === 'timeZoneName' && timeZone === 'UTC' ? 'UTC' : part.value).join('')
}
