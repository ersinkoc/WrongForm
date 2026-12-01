import { v } from '@oxog/vld'
import { defineFieldType, optionSchema } from '@wrongform/plugin-sdk/client'
import type { Option } from '@wrongform/plugin-sdk/client'
import { textValue } from './text-value.js'

const defaultOptions: Option[] = [
  { value: 'option-1', label: { en: 'Option 1', tr: 'Seçenek 1' } },
  { value: 'option-2', label: { en: 'Option 2', tr: 'Seçenek 2' } },
]
const propsSchema = v.strictObject({
  options: v.array(optionSchema).min(1).refine(options =>
    new Set(options.map(option => option.value)).size === options.length
      && options.every(option => option.value.trim() && Object.values(option.label).some(label => label.trim())),
  'Use distinct option values and a label for each choice.').default(defaultOptions),
  columns: v.number().int().min(1).max(4).default(1),
})

export type RadioProps = v.infer<typeof propsSchema>

export const radioField = defineFieldType<RadioProps, string>({
  isEmpty: textValue.isEmpty,
  export: textValue.export,
  name: 'radio', version: 1, kind: 'field', category: 'choice', icon: 'text',
  label: { en: 'Single choice', tr: 'Tek seçim' }, propsSchema, defaultProps: { options: defaultOptions, columns: 1 },
  exprType: 'string',
  valueSchema: ({ options }) => v.string()
    .refine(value => options.some(option => option.value === value), 'Choose one of the listed options.')
    .meta({ examples: options.map(option => option.value) }),
  ai: { description: 'One answer from a visible list of static choices.', propsHint: 'Give each option a stable value and a label in the form language.' },
})
