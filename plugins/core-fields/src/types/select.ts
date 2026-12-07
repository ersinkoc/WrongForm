import { v } from '@oxog/vld'
import { defineFieldType } from '@wrongform/plugin-sdk/client'
import { choiceSourceProps, choiceValue, defaultChoices, staticOptions } from './choice.js'

const propsSchema = v.strictObject({
  ...choiceSourceProps,
  options: staticOptions,
  searchable: v.boolean().default(false),
})

export type SelectProps = v.infer<typeof propsSchema>

export const selectField = defineFieldType<SelectProps, string>({
  ...choiceValue,
  name: 'select', version: 1, kind: 'field', category: 'choice', icon: 'text',
  label: { en: 'Dropdown', tr: 'Açılır liste' }, propsSchema, defaultProps: { options: defaultChoices, searchable: false },
  exprType: 'string',
  ai: { digitize: { type: 'select' }, description: 'One answer from a compact dropdown.', propsHint: 'Enable searchable for long lists of options.' },
})
