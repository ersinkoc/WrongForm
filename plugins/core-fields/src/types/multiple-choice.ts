import { v } from '@oxog/vld'
import { choiceSourceProps, defaultChoices, hasDynamicChoices, staticOptions } from './choice.js'
import { textValue } from './text-value.js'

export const choiceCountProps = {
  ...choiceSourceProps,
  options: staticOptions,
  minSelected: v.number().int().min(0).default(0),
  maxSelected: v.number().int().min(1).exactOptional(),
}
const shape = v.strictObject(choiceCountProps)
export type MultipleChoiceProps = v.infer<typeof shape>

export const choiceCountError = 'The minimum must fit the available options and maximum.'
export function validChoiceCount(props: MultipleChoiceProps): boolean {
  const { options, minSelected, maxSelected } = props
  return (hasDynamicChoices(props) || minSelected <= options.length) && (maxSelected === undefined || minSelected <= maxSelected)
}
export const multipleChoiceSchema = shape.refine(validChoiceCount, choiceCountError)

export const multipleChoiceValue = {
  defaultProps: { options: defaultChoices, minSelected: 0 },
  exprType: { kind: 'list', item: 'string' } as const,
  valueSchema(props: MultipleChoiceProps) {
    const { options, minSelected } = props
    if (hasDynamicChoices(props)) return v.array(v.string()).refine(values =>
      new Set(values).size === values.length && values.every(value => value.trim()), 'Choose distinct listed options.')
    const keys = new Set(options.map(option => option.value))
    const example = options.slice(0, Math.max(minSelected, 1)).map(option => option.value)
    return v.array(v.string())
      .refine(values => new Set(values).size === values.length && values.every(value => keys.has(value)), 'Choose distinct listed options.')
      .meta({ examples: [example] })
  },
  isEmpty: (value: string[] | null) => value === null || Array.isArray(value) && value.length === 0,
  validate(value: string[], { minSelected, maxSelected }: MultipleChoiceProps) {
    if (value.length < minSelected) return [{
      code: 'core-fields.choices_min', message: {
        en: minSelected === 1 ? 'Choose at least one option.' : `Choose at least ${minSelected} options.`,
        tr: `En az ${minSelected} seçenek işaretle.`,
      },
    }]
    if (maxSelected !== undefined && value.length > maxSelected) return [{
      code: 'core-fields.choices_max', message: {
        en: maxSelected === 1 ? 'Choose at most one option.' : `Choose at most ${maxSelected} options.`,
        tr: `En fazla ${maxSelected} seçenek işaretle.`,
      },
    }]
    return []
  },
  export: { columns: textValue.export.columns, cells: (value: string[] | undefined) => [value ? JSON.stringify(value) : null] },
}
