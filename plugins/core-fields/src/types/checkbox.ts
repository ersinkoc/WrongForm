import { v } from '@oxog/vld'
import { defineFieldType, textSchema } from '@wrongform/plugin-sdk/client'
import { textValue } from './text-value.js'

const defaultText = { en: 'I agree', tr: 'Onaylıyorum' }
const consentText = textSchema.refine(labels => Object.values(labels).some(label => label.trim()), 'Enter consent text.')
  .default(defaultText).meta({ 'x-wrongform-ui': 'localized-text' })
const propsSchema = v.strictObject({ text: consentText })
const booleanValue = v.boolean()

export type CheckboxProps = v.infer<typeof propsSchema>

export const checkboxField = defineFieldType<CheckboxProps, boolean>({
  name: 'checkbox', version: 1, kind: 'field', category: 'choice', icon: 'check',
  label: { en: 'Consent checkbox', tr: 'Onay kutusu' }, propsSchema, defaultProps: { text: defaultText },
  exprType: 'boolean', valueSchema: () => booleanValue,
  isEmpty: value => value !== true,
  export: { columns: textValue.export.columns, cells: value => [value ?? null] },
  ai: { digitize: { type: 'checkbox' }, description: 'An explicit consent checkbox. A required answer must be checked.',
    propsHint: 'Write consent in text. Use [label](https://example.test) for links.' },
})
