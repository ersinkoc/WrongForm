import kairos from '@oxog/kairos'
import { v } from '@oxog/vld'
import type { FieldTypeDef } from '@wrongform/plugin-sdk/client'
import { textValue } from './text-value.js'

const dateExpression = v.string().min(1).max(2_000).meta({ 'x-wrongform-ui': 'expression' }).exactOptional()
const propsSchema = v.strictObject({ disableWeekends: v.boolean().default(false), min: dateExpression, max: dateExpression })
export const calendarDateSchema = v.string().date().refine(value => !value.startsWith('0000-') && kairos.utc(value).isValid(), 'Use a calendar date.')
  .meta({ examples: ['2026-03-02', '2024-02-29'] })

export type DateProps = v.infer<typeof propsSchema>

export function dateBounds(expressionProps: Readonly<Record<string, unknown>> | undefined) {
  const min = calendarDateSchema.safeParse(expressionProps?.min).data
  const max = calendarDateSchema.safeParse(expressionProps?.max).data
  return { ...(min && { min }), ...(max && { max }) }
}

export const dateField: Extract<FieldTypeDef<DateProps, string>, { kind: 'field' }> = {
  name: 'date', version: 1, kind: 'field', category: 'date', icon: 'calendar',
  label: { en: 'Date', tr: 'Tarih' }, propsSchema, defaultProps: { disableWeekends: false },
  exprType: 'date', expressions: { min: 'date', max: 'date' }, valueSchema: () => calendarDateSchema,
  isEmpty: textValue.isEmpty,
  normalize: raw => typeof raw === 'string' ? raw.trim() : null,
  validate(value, { disableWeekends }, context) {
    const { min, max } = dateBounds(context.expressionProps)
    if (min && max && max < min) return [{
      code: 'core-fields.date_range_reversed', message: { en: 'The date range is unavailable.', tr: 'Tarih aralığı kullanılamıyor.' },
    }]
    if (min && value < min) return [{
      code: 'core-fields.date_too_early', message: { en: `Choose ${min} or later.`, tr: `${min} veya daha sonraki bir tarihi seç.` },
    }]
    if (max && value > max) return [{
      code: 'core-fields.date_too_late', message: { en: `Choose ${max} or earlier.`, tr: `${max} veya daha önceki bir tarihi seç.` },
    }]
    if (!disableWeekends) return []
    const weekday = kairos.utc(value).day()
    return weekday === 0 || weekday === 6 ? [{
      code: 'core-fields.weekend', message: { en: 'Choose a weekday.', tr: 'Hafta içi bir gün seç.' },
    }] : []
  },
  export: textValue.export,
  ai: { digitize: { type: 'date' }, description: 'A calendar date stored as YYYY-MM-DD.', propsHint: 'Set min or max to WFX expressions returning dates. Use disableWeekends to accept weekdays only.' },
}
