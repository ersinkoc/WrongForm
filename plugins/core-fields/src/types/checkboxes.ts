import { v } from '@oxog/vld'
import type { FieldTypeDef } from '@wrongform/plugin-sdk/client'
import { choiceVariant } from './choice.js'
import { choiceCountError, choiceCountProps, multipleChoiceValue, validChoiceCount } from './multiple-choice.js'

const shape = v.strictObject({ ...choiceCountProps, columns: v.number().int().min(1).max(4).default(1), variant: choiceVariant })
export type CheckboxesProps = v.infer<typeof shape>

export const checkboxesField: Extract<FieldTypeDef<CheckboxesProps, string[]>, { kind: 'field' }> = {
  ...multipleChoiceValue,
  name: 'checkboxes', version: 1, kind: 'field', category: 'choice', icon: 'text',
  label: { en: 'Multiple choice', tr: 'Çoklu seçim' },
  propsSchema: shape.refine(validChoiceCount, choiceCountError),
  defaultProps: { ...multipleChoiceValue.defaultProps, columns: 1, variant: 'default' },
  ai: { digitize: { type: 'checkboxes' }, description: 'Choose multiple answers from a visible list.', propsHint: 'Give each option a unique value. Set minimum and maximum selections when needed.' },
}
