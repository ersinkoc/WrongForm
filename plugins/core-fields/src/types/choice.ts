import { v } from '@oxog/vld'
import { choiceSourceSchema, optionSchema } from '@wrongform/plugin-sdk/client'
import type { Option, VldSchema } from '@wrongform/plugin-sdk/client'
import { textValue } from './text-value.js'

export const defaultChoices: Option[] = [
  { value: 'option-1', label: { en: 'Option 1', tr: 'Seçenek 1' } },
  { value: 'option-2', label: { en: 'Option 2', tr: 'Seçenek 2' } },
]

export function usableChoices(options: readonly Option[]): boolean {
  return new Set(options.map(option => option.value)).size === options.length
    && options.every(option => option.value.trim() && Object.values(option.label).some(label => label.trim()))
}

export function staticChoiceList(defaultOptions: Option[]): VldSchema<Option[]> {
  return v.array(optionSchema).min(1).refine(usableChoices,
  'Use distinct option values and a label for each choice.').default(defaultOptions)
}

export const staticOptions = staticChoiceList(defaultChoices)

/** Each respondent sees the options or rows in another order. Pinned ones keep their position. */
export const shuffleOptions = v.boolean().meta({ title: 'builder.property.shuffleOptions' }).exactOptional()
export const shuffleRows = v.boolean().meta({ title: 'builder.property.shuffleRows' }).exactOptional()
export const pinned = v.boolean().meta({ title: 'builder.property.pinned' }).exactOptional()

export const choiceSourceProps = {
  shuffle: shuffleOptions,
  optionsSource: choiceSourceSchema.exactOptional(),
  optionsFilter: v.string().meta({ 'x-wrongform-ui': 'expression' }).exactOptional(),
}

/** How the options look. Answers, rules and exports stay the same for every variant. */
export const choiceVariant = v.enum(['default', 'buttons', 'images', 'dropdown']).default('default')
export const selectVariant = v.enum(['default', 'buttons', 'images']).default('default')

type ChoiceSource = v.infer<typeof choiceSourceSchema>
export interface OptionSearchProps {
  readonly options: readonly Option[]
  readonly optionsSource?: ChoiceSource | undefined
}

export function hasDynamicChoices({ optionsSource }: Pick<OptionSearchProps, 'optionsSource'>): boolean {
  return optionsSource?.kind === 'dataset' || optionsSource?.kind === 'dataSource'
}

export const choiceValue = {
  isEmpty: textValue.isEmpty,
  export: textValue.export,
  valueSchema(props: OptionSearchProps) {
    if (hasDynamicChoices(props)) return v.string().refine(value => Boolean(value.trim()), 'Choose a listed option.')
    const { options } = props
    return v.string().refine(value => options.some(option => option.value === value), 'Choose one of the listed options.')
      .meta({ examples: options.map(option => option.value) })
  },
}
