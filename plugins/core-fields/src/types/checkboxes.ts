import { v } from '@oxog/vld'
import { defineFieldType } from '@wrongform/plugin-sdk/client'
import { defaultChoices, staticOptions } from './choice.js'
import { textValue } from './text-value.js'

const shape = v.strictObject({
  options: staticOptions,
  columns: v.number().int().min(1).max(4).default(1),
  minSelected: v.number().int().min(0).default(0),
  maxSelected: v.number().int().min(1).exactOptional(),
})
const propsSchema = shape.refine(({ options, minSelected, maxSelected }) =>
  minSelected <= options.length && (maxSelected === undefined || minSelected <= maxSelected),
'The minimum must fit the available options and maximum.')

export type CheckboxesProps = v.infer<typeof shape>

export const checkboxesField = defineFieldType<CheckboxesProps, string[]>({
  name: 'checkboxes', version: 1, kind: 'field', category: 'choice', icon: 'text',
  label: { en: 'Multiple choice', tr: 'Çoklu seçim' }, propsSchema,
  defaultProps: { options: defaultChoices, columns: 1, minSelected: 0 },
  exprType: { kind: 'list', item: 'string' },
  valueSchema({ options, minSelected }: CheckboxesProps) {
    const keys = new Set(options.map(option => option.value))
    const example = options.slice(0, Math.max(minSelected, 1)).map(option => option.value)
    return v.array(v.string())
      .refine(values => new Set(values).size === values.length && values.every(value => keys.has(value)), 'Choose distinct listed options.')
      .meta({ examples: [example] })
  },
  isEmpty: value => value === null || Array.isArray(value) && value.length === 0,
  validate(value, { minSelected, maxSelected }) {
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
  export: { columns: textValue.export.columns, cells: value => [value ? JSON.stringify(value) : null] },
  ai: { description: 'Choose multiple answers from a visible list.', propsHint: 'Give each option a unique value. Set minimum and maximum selections when needed.' },
})
