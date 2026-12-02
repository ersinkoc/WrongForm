import { v } from '@oxog/vld'
import { optionSchema } from '@wrongform/plugin-sdk/client'
import type { Option, VldSchema } from '@wrongform/plugin-sdk/client'
import { textValue } from './text-value.js'

export const defaultChoices: Option[] = [
  { value: 'option-1', label: { en: 'Option 1', tr: 'Seçenek 1' } },
  { value: 'option-2', label: { en: 'Option 2', tr: 'Seçenek 2' } },
]

export function staticChoiceList(defaultOptions: Option[]): VldSchema<Option[]> {
  return v.array(optionSchema).min(1).refine(options =>
    new Set(options.map(option => option.value)).size === options.length
      && options.every(option => option.value.trim() && Object.values(option.label).some(label => label.trim())),
  'Use distinct option values and a label for each choice.').default(defaultOptions)
}

export const staticOptions = staticChoiceList(defaultChoices)

export const choiceValue = {
  isEmpty: textValue.isEmpty,
  export: textValue.export,
  valueSchema: ({ options }: { readonly options: readonly Option[] }) => v.string()
    .refine(value => options.some(option => option.value === value), 'Choose one of the listed options.')
    .meta({ examples: options.map(option => option.value) }),
}
