import { v } from '@oxog/vld'
import { defineFieldType } from '@wrongform/plugin-sdk/client'
import { textValue } from './text-value.js'

export const clockTime = v.string().regex(/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/u, 'Use a time in HH:mm format.').meta({ examples: ['09:00'] })
const propsSchema = v.strictObject({
  min: clockTime.exactOptional(), max: clockTime.exactOptional(), stepMinutes: v.number().int().min(1).max(1440).default(1),
}).refine(({ min, max }) => min === undefined || max === undefined || min <= max, 'Minimum must be at most maximum.')

export type TimeProps = v.infer<typeof propsSchema>
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))

export const timeField = defineFieldType<TimeProps, string>({
  ...textValue,
  name: 'time', version: 1, kind: 'field', category: 'date', icon: 'clock',
  label: { en: 'Time', tr: 'Saat' }, propsSchema, defaultProps: { stepMinutes: 1 }, exprType: 'string',
  valueSchema: () => clockTime,
  normalize: raw => typeof raw === 'string' ? raw.trim() : null,
  validate(value, { min, max, stepMinutes }) {
    if (min !== undefined && value < min) return [{
      code: 'core-fields.time_min', message: { en: `Choose ${min} or later.`, tr: `${min} veya sonrasını seç.` },
    }]
    if (max !== undefined && value > max) return [{
      code: 'core-fields.time_max', message: { en: `Choose ${max} or earlier.`, tr: `${max} veya öncesini seç.` },
    }]
    const start = min === undefined ? 0 : minutes(min)
    if ((minutes(value) - start) % stepMinutes !== 0) return [{
      code: 'core-fields.time_step', message: { en: `Choose a time in ${stepMinutes}-minute increments.`, tr: `${stepMinutes} dakikalık adımlarla saat seç.` },
    }]
    return []
  },
  ai: { description: 'A time of day stored as 24-hour HH:mm.', propsHint: 'min and max are inclusive. stepMinutes starts at min or midnight.' },
})
