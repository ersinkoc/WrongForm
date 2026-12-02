import { Temporal } from 'temporal-polyfill'
import { calendarDateSchema } from './types/date.js'
import { instantSchema } from './types/datetime.js'
import { clockTime } from './types/time.js'

export interface WallTime {
  readonly date: string | null
  readonly time: string
  readonly offset?: string
}

export function readWallTime(value: string | null, timezone: string): WallTime {
  if (value && instantSchema.safeParse(value).success) {
    const clock = Temporal.Instant.from(value).toZonedDateTimeISO(timezone)
    return { date: clock.toPlainDate().toString(), time: clock.toPlainTime().toString({ smallestUnit: 'minute' }), offset: clock.offset }
  }
  const [date, time] = value?.split('T') ?? []
  return { date: calendarDateSchema.safeParse(date).data ?? null, time: clockTime.safeParse(time).data ?? '' }
}

export function dateTimeChoices(date: string | null, time: string, timezone: string): { offset: string; value: string }[] {
  if (!calendarDateSchema.safeParse(date).success || !clockTime.safeParse(time).success) return []
  const wall = Temporal.PlainDateTime.from(`${date}T${time}`)
  const earlier = wall.toZonedDateTime(timezone, { disambiguation: 'earlier' })
  const later = wall.toZonedDateTime(timezone, { disambiguation: 'later' })
  const candidates = earlier.epochNanoseconds === later.epochNanoseconds ? [earlier] : [earlier, later]
  return candidates.flatMap(candidate => {
    if (!candidate.toPlainDateTime().equals(wall)) return []
    const value = candidate.toInstant().toString({ smallestUnit: 'second' })
    return instantSchema.safeParse(value).success ? [{ value, offset: candidate.offset }] : []
  })
}
