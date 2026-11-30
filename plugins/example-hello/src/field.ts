import { v } from '@oxog/vld'
import { defineFieldType } from '@wrongform/plugin-sdk/client'

const propsSchema = v.strictObject({ placeholder: v.string() })
export type HelloProps = v.infer<typeof propsSchema>

export const helloField = defineFieldType({
  name: 'hello',
  version: 1,
  kind: 'field',
  category: 'basic',
  icon: 'text',
  label: { en: 'Hello', tr: 'Merhaba' },
  propsSchema,
  defaultProps: { placeholder: '' },
  valueSchema: () => v.string(),
  exprType: 'string',
  ai: { description: 'A single-line text field for the Hello SDK example.' },
})
