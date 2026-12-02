import { v } from '@oxog/vld'
import { defineFieldType } from '@wrongform/plugin-sdk/client'
import { numericValue } from './numeric-value.js'

const integer = v.number().int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER)
const label = v.record(v.string().min(1).max(200)).meta({ 'x-wrongform-ui': 'localized-text' })
const propsSchema = v.strictObject({
  min: integer.default(0), max: integer.default(10), minLabel: label.exactOptional(), maxLabel: label.exactOptional(),
}).refine(({ min, max }) => min <= max, 'Minimum must be at most maximum.')

export type ScaleProps = v.infer<typeof propsSchema>

export const scaleField = defineFieldType<ScaleProps, number>({
  ...numericValue,
  name: 'scale', version: 1, kind: 'field', category: 'choice', icon: 'number',
  label: { en: 'Scale', tr: 'Puan ölçeği' }, propsSchema, defaultProps: { min: 0, max: 10 },
  valueSchema: ({ min, max }) => v.number().int().min(min).max(max),
  ai: { description: 'A score on an inclusive integer scale, such as a 0–10 recommendation question.' },
})
