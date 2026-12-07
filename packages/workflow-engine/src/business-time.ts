import { durationMilliseconds } from './duration.js'

export interface BusinessCalendar {
  readonly timezone: string
  readonly days: readonly number[]
  readonly from: string
  readonly to: string
  readonly holidays?: readonly string[]
}

const day = 86_400_000
const maxDays = 36_600
const datePattern = /^\d{4}-\d{2}-\d{2}$/
const instantPattern = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/

function dateMilliseconds(date: string): number {
  if (!datePattern.test(date)) throw new RangeError('workflow.invalid_calendar_date')
  const parsed = new Date(date)
  if (!Number.isFinite(parsed.getTime()) || !parsed.toISOString().startsWith(date)) {
    throw new RangeError('workflow.invalid_calendar_date')
  }
  return parsed.getTime()
}

function localTime(instant: number, format: Intl.DateTimeFormat): number {
  const parts = Object.fromEntries(format.formatToParts(instant).map(part => [part.type, part.value]))
  const year = parts.year?.padStart(4, '0')
  return Date.parse(`${year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`)
}

function utcTime(wall: number, format: Intl.DateTimeFormat): number {
  const estimates = [wall - day, wall, wall + day].map(anchor => wall + anchor - localTime(anchor, format))
  const candidates = estimates.map(instant => ({ instant, wall: localTime(instant, format) }))
  const compatible = candidates.filter(candidate => candidate.wall >= wall)
    .sort((left, right) => left.wall - right.wall || left.instant - right.instant)[0]
  if (!compatible) throw new RangeError('workflow.calendar_range')
  return compatible.instant
}

function minutes(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
}

export function addBusinessDuration(start: string, duration: string, calendar: BusinessCalendar): string {
  const date = instantPattern.exec(start)?.[1]
  if (!date || start !== start.trim()) throw new RangeError('workflow.invalid_calendar_instant')
  dateMilliseconds(date)
  const startTime = Date.parse(start)
  const days = new Set(calendar.days)
  if (calendar.from.length !== 5 || calendar.to.length !== 5 ||
    !timePattern.test(calendar.from) || !timePattern.test(calendar.to) || calendar.from >= calendar.to ||
    !days.size || [...days].some(day => !Number.isInteger(day) || day < 1 || day > 7)) {
    throw new RangeError('workflow.invalid_calendar')
  }
  const holidays = new Set(calendar.holidays?.map(dateMilliseconds))
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone: calendar.timezone, calendar: 'iso8601', numberingSystem: 'latn', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  })
  let remaining = durationMilliseconds(duration)
  if (remaining === 0) return new Date(startTime).toISOString()

  const from = minutes(calendar.from) * 60_000
  const to = minutes(calendar.to) * 60_000
  const firstDay = Math.floor(localTime(startTime, format) / day) * day
  for (let index = 0; index < maxDays; index++) {
    const currentDay = firstDay + index * day
    const weekday = new Date(currentDay).getUTCDay() || 7
    if (!days.has(weekday) || holidays.has(currentDay)) continue
    const open = Math.max(startTime, utcTime(currentDay + from, format))
    const close = utcTime(currentDay + to, format)
    if (open >= close) continue
    if (remaining <= close - open) return new Date(open + remaining).toISOString()
    remaining -= close - open
  }
  throw new RangeError('workflow.calendar_range')
}
