import kairos from '@oxog/kairos'
import { v } from '@oxog/vld'
import type { FieldTypeDef } from '@wrongform/plugin-sdk/client'
import { calendarDateSchema } from './date.js'

const days = v.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const propsSchema = v.strictObject({ minDays: days.exactOptional(), maxDays: days.exactOptional() })
  .refine(({ minDays, maxDays }) => minDays === undefined || maxDays === undefined || minDays <= maxDays,
    'Minimum days must be at most maximum days.')
const rawRange = v.strictObject({ start: v.string(), end: v.string() })
export const calendarRangeSchema = rawRange.extend({ start: calendarDateSchema, end: calendarDateSchema })
  .refine(({ start, end }) => start <= end, 'The end date must be on or after the start date.')

export type DateRangeProps = v.infer<typeof propsSchema>
export type DateRangeValue = v.infer<typeof calendarRangeSchema>

export const dateRangeField: Extract<FieldTypeDef<DateRangeProps, DateRangeValue>, { kind: 'field' }> = {
  name: 'daterange', version: 1, kind: 'field', category: 'date', icon: 'calendar',
  label: { en: 'Date range', tr: 'Tarih aralığı' }, propsSchema, defaultProps: {},
  exprType: { kind: 'record', fields: { start: 'date', end: 'date' } },
  valueSchema: () => calendarRangeSchema,
  isEmpty: value => !value?.start && !value?.end,
  normalize(raw) {
    const parsed = rawRange.safeParse(raw)
    return parsed.success ? { start: parsed.data.start.trim(), end: parsed.data.end.trim() } : null
  },
  validate(value, { minDays, maxDays }) {
    const length = kairos.utc(value.end).diff(kairos.utc(value.start), 'day')
    if (minDays !== undefined && length < minDays) return [{
      code: 'core-fields.range_too_short',
      message: { en: `Choose dates at least ${minDays} days apart.`, tr: `Aralarında en az ${minDays} gün olan tarihler seç.` },
    }]
    if (maxDays !== undefined && length > maxDays) return [{
      code: 'core-fields.range_too_long',
      message: { en: `Choose dates at most ${maxDays} days apart.`, tr: `Aralarında en fazla ${maxDays} gün olan tarihler seç.` },
    }]
    return []
  },
  export: {
    columns: node => [{ suffix: '', label: node.label ?? { en: node.key } }],
    cells: value => [value ? `${value.start} – ${value.end}` : null],
  },
  ai: { description: 'An ordered pair of calendar dates, measured in elapsed UTC calendar days.' },
}
