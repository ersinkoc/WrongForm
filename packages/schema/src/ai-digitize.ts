import { v } from '@oxog/vld'

export const digitizeFieldType = v.enum(['text', 'textarea', 'number', 'date', 'email', 'phone', 'select', 'radio', 'checkboxes',
  'checkbox', 'signature', 'file', 'address', 'id-number', 'money', 'table'])
export const digitizeFieldHint = v.strictObject({
  type: digitizeFieldType, country: v.string().regex(/^[A-Z]{2}$/u).exactOptional(),
})
export type DigitizeFieldType = v.infer<typeof digitizeFieldType>
export type DigitizeFieldHint = v.infer<typeof digitizeFieldHint>
