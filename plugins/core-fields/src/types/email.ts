import { v } from '@oxog/vld'
import { defineFieldType } from '@wrongform/plugin-sdk/client'
import { textValue } from './text-value.js'

const propsSchema = v.strictObject({})
const emailValue = v.string().max(254).email().meta({ examples: ['ada@example.test'] })

export type EmailProps = v.infer<typeof propsSchema>

export const emailField = defineFieldType<EmailProps, string>({
  name: 'email', version: 1, kind: 'field', category: 'basic', icon: 'mail',
  label: { en: 'Email address', tr: 'E-posta adresi' }, propsSchema, defaultProps: {}, pii: true,
  exprType: 'string', valueSchema: () => emailValue,
  isEmpty: textValue.isEmpty,
  normalize(raw) {
    if (typeof raw !== 'string') return null
    const text = raw.trim()
    const domain = text.lastIndexOf('@') + 1
    return domain ? text.slice(0, domain) + text.slice(domain).toLowerCase() : text
  },
  export: textValue.export,
  ai: { digitize: { type: 'email' }, description: 'An email address with a normalized domain and a preserved local part.' },
})
