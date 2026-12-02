import { v } from '@oxog/vld'
import { defineFieldType } from '@wrongform/plugin-sdk/client'
import { textValue } from './text-value.js'

const propsSchema = v.strictObject({})
const internationalNumber = v.string().regex(/^\+[1-9][0-9]{1,14}$/u).meta({ examples: ['+12025550146'] })

export type PhoneProps = v.infer<typeof propsSchema>

export const phoneField = defineFieldType<PhoneProps, string>({
  name: 'phone', version: 1, kind: 'field', category: 'basic', icon: 'phone',
  label: { en: 'Phone number', tr: 'Telefon numarası' }, propsSchema, defaultProps: {}, pii: true,
  exprType: 'string', valueSchema: () => internationalNumber,
  isEmpty: textValue.isEmpty,
  normalize(raw) {
    if (typeof raw !== 'string') return null
    const text = raw.trim()
    return text.replace(/[\s().-]/gu, '') || text
  },
  export: textValue.export,
  ai: { description: 'An international phone string with a leading plus and the country code.' },
})
