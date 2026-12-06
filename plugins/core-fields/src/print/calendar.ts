import kairos from '@oxog/kairos'
import { calendarDateFormatter } from '@wrongform/plugin-sdk/client'
import { calendarDateSchema } from '../types/date.js'
import { calendarRangeSchema } from '../types/daterange.js'

export function printDate(value: unknown, locale: string): string | undefined {
  const date = calendarDateSchema.safeParse(value).data
  if (date) return calendarDateFormatter(locale).format(kairos.utc(date).toDate())
}

export function printDateRange(value: unknown, locale: string): string | undefined {
  const range = calendarRangeSchema.safeParse(value).data
  if (range) return calendarDateFormatter(locale).formatRange(kairos.utc(range.start).toDate(), kairos.utc(range.end).toDate())
}
