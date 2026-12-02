import { defineFieldType } from '@wrongform/plugin-sdk/client'
import { multipleChoiceSchema, multipleChoiceValue } from './multiple-choice.js'
import type { MultipleChoiceProps } from './multiple-choice.js'

export const multiselectField = defineFieldType<MultipleChoiceProps, string[]>({
  ...multipleChoiceValue,
  name: 'multiselect', version: 1, kind: 'field', category: 'choice', icon: 'text',
  label: { en: 'Multiple-choice dropdown', tr: 'Çoklu açılır liste' }, propsSchema: multipleChoiceSchema,
  ai: { description: 'Choose one or more answers from a compact dropdown.', propsHint: 'Give each option a unique value. Set minimum and maximum selections when needed.' },
})
