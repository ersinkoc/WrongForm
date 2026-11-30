import { defineFunction, finiteNumber } from './types.js'
import type { ExprFunctionDef, ExprValue } from './types.js'

interface CalendarDate {
  year: number
  month: number
  day: number
}

const DATE = Object.freeze({ type: 'date' as const })
const NUMBER = Object.freeze({ type: 'number' as const })
const DATE_SOURCE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/
const MONTH_STARTS = Object.freeze([0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334, 365])

function leapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
}

function daysInMonth(year: number, month: number): number {
  if (month === 2 && leapYear(year)) return 29
  return (MONTH_STARTS[month] ?? 0) - (MONTH_STARTS[month - 1] ?? 0)
}

function parseDate(value: ExprValue | undefined): CalendarDate | undefined {
  if (typeof value !== 'string' || !DATE_SOURCE.test(value)) return
  const year = Number(value.slice(0, 4))
  const month = Number(value.slice(5, 7))
  const day = Number(value.slice(8, 10))
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return
  return { year, month, day }
}

function formatDate(date: CalendarDate): string {
  return `${String(date.year).padStart(4, '0')}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`
}

function daysBeforeYear(year: number): number {
  return year * 365 + Math.floor((year + 3) / 4) - Math.floor((year + 99) / 100) + Math.floor((year + 399) / 400)
}

function ordinal(date: CalendarDate): number {
  const leapDay = date.month > 2 && leapYear(date.year) ? 1 : 0
  return daysBeforeYear(date.year) + (MONTH_STARTS[date.month - 1] ?? 0) + leapDay + date.day - 1
}

export function dayOrdinal(source: string): number | null {
  const date = parseDate(source)
  return date ? ordinal(date) : null
}

function fromOrdinal(value: number): CalendarDate | undefined {
  if (value < 0 || value >= daysBeforeYear(10_000)) return
  let low = 0
  let high = 10_000
  while (high - low > 1) {
    const year = Math.floor((low + high) / 2)
    if (daysBeforeYear(year) > value) high = year
    else low = year
  }
  let remainder = value - daysBeforeYear(low)
  let month = 1
  while (remainder >= daysInMonth(low, month)) {
    remainder -= daysInMonth(low, month)
    month++
  }
  return { year: low, month, day: remainder + 1 }
}

function shiftMonth(date: CalendarDate, delta: number): CalendarDate | undefined {
  const absoluteMonth = date.year * 12 + date.month - 1 + delta
  if (absoluteMonth < 0 || absoluteMonth >= 120_000) return
  const year = Math.floor(absoluteMonth / 12)
  const month = absoluteMonth % 12 + 1
  return { year, month, day: Math.min(date.day, daysInMonth(year, month)) }
}

function completedMonths(a: CalendarDate, b: CalendarDate): number {
  const order = ordinal(a) - ordinal(b)
  if (order < 0) {
    const months = completedMonths(b, a)
    return months === 0 ? 0 : -months
  }
  const calendarMonths = (a.year - b.year) * 12 + a.month - b.month
  const anniversary = shiftMonth(b, calendarMonths)
  return anniversary && ordinal(anniversary) > ordinal(a) ? calendarMonths - 1 : calendarMonths
}

function weekday(date: CalendarDate): number {
  const epoch = daysBeforeYear(1970)
  const dayFromMonday = (ordinal(date) - epoch + 3) % 7
  return (dayFromMonday + 7) % 7 + 1
}

function add(name: string, change: (date: CalendarDate, delta: number) => CalendarDate | undefined): ExprFunctionDef {
  return defineFunction(name, { params: [DATE, NUMBER], returns: 'date' }, ([source, delta]) => {
    const date = parseDate(source)
    if (!date || !finiteNumber(delta) || !Number.isSafeInteger(delta)) return null
    const next = change(date, delta)
    return next ? formatDate(next) : null
  })
}

function diff(name: string, measure: (a: CalendarDate, b: CalendarDate) => number): ExprFunctionDef {
  return defineFunction(name, { params: [DATE, DATE], returns: 'number' }, ([first, second]) => {
    const a = parseDate(first)
    const b = parseDate(second)
    return a && b ? measure(a, b) : null
  })
}

function part(name: string, read: (date: CalendarDate) => number): ExprFunctionDef {
  return defineFunction(name, { params: [DATE], returns: 'number' }, ([source]) => {
    const date = parseDate(source)
    return date ? read(date) : null
  })
}

export const dateFunctions = Object.freeze([
  defineFunction('date', { params: [{ type: 'string' }], returns: 'date' }, ([source]) => parseDate(source) ? source ?? null : null),
  add('addDays', (date, delta) => fromOrdinal(ordinal(date) + delta)),
  add('addMonths', shiftMonth),
  add('addYears', (date, delta) => shiftMonth(date, delta * 12)),
  diff('diffDays', (a, b) => ordinal(a) - ordinal(b)),
  diff('diffMonths', completedMonths),
  diff('diffYears', (a, b) => Math.trunc(completedMonths(a, b) / 12) || 0),
  part('year', date => date.year),
  part('month', date => date.month),
  part('day', date => date.day),
  part('weekday', weekday),
  defineFunction('isWeekend', { params: [DATE], returns: 'boolean' }, ([source]) => {
    const date = parseDate(source)
    return date ? weekday(date) >= 6 : null
  }),
])
