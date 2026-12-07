import { v } from '@oxog/vld'
import { defineFieldType } from '@wrongform/plugin-sdk/client'
import { characterLimit, textValue } from './text-value.js'

const propsSchema = v.strictObject({
  rows: v.number().int().positive().max(2_147_483_647).default(4),
  maxLength: characterLimit.exactOptional(),
  autoGrow: v.boolean().default(false),
})
export type LongTextProps = v.infer<typeof propsSchema>

export const textareaField = defineFieldType<LongTextProps, string>({
  ...textValue,
  name: 'textarea',
  version: 1,
  kind: 'field',
  category: 'basic',
  icon: 'text',
  label: { en: 'Long text', tr: 'Uzun metin' },
  propsSchema,
  defaultProps: { rows: 4, autoGrow: false },
  exprType: 'string',
  normalize: raw => typeof raw === 'string' ? raw.replace(/\r\n?/gu, '\n') : null,
  ai: { digitize: { type: 'textarea' }, description: 'Multiline text for notes, explanations, or feedback.' },
})
