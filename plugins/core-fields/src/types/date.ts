import kairos from '@oxog/kairos'
import { v } from '@oxog/vld'
import { defineFieldType } from '@wrongform/plugin-sdk/client'
import { textValue } from './text-value.js'

const propsSchema = v.strictObject({ disableWeekends: v.boolean().default(false) })
export const calendarDateSchema = v.string().date().refine(value => !value.startsWith('0000-') && kairos.utc(value).isValid(), 'Use a calendar date.')
  .meta({ examples: ['2026-03-02', '2024-02-29'] })

export type DateProps = v.infer<typeof propsSchema>

export const dateField = defineFieldType<DateProps, string>({
  name: 'date', version: 1, kind: 'field', category: 'date', icon: 'calendar',
  label: { en: 'Date', tr: 'Tarih' }, propsSchema, defaultProps: { disableWeekends: false },
  exprType: 'date', valueSchema: () => calendarDateSchema,
  isEmpty: textValue.isEmpty,
  normalize: raw => typeof raw === 'string' ? raw.trim() : null,
  validate(value, { disableWeekends }) {
    if (!disableWeekends) return []
    const weekday = kairos.utc(value).day()
    return weekday === 0 || weekday === 6 ? [{
      code: 'core-fields.weekend', message: { en: 'Choose a weekday.', tr: 'Hafta içi bir gün seç.' },
    }] : []
  },
  export: textValue.export,
  ai: { description: 'A calendar date stored as YYYY-MM-DD.', propsHint: 'Set disableWeekends for forms accepting weekdays only.' },
})
