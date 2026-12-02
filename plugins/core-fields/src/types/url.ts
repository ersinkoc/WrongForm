import { v } from '@oxog/vld'
import { defineFieldType } from '@wrongform/plugin-sdk/client'
import { textValue } from './text-value.js'

const protocols = ['https', 'http'] as const
const propsSchema = v.strictObject({
  protocols: v.array(v.enum(protocols)).min(1).max(protocols.length)
    .refine(values => new Set(values).size === values.length, 'Select each protocol once.')
    .default([...protocols]),
})
export const webAddress = v.string().url().regex(/^https?:\/\/[^/\s][^\s]*$/iu, 'Use an absolute web address.')

export type UrlProps = v.infer<typeof propsSchema>

export const urlField = defineFieldType<UrlProps, string>({
  isEmpty: textValue.isEmpty,
  export: textValue.export,
  name: 'url', version: 1, kind: 'field', category: 'basic', icon: 'text',
  label: { en: 'Website URL', tr: 'Web adresi' }, propsSchema, defaultProps: { protocols: [...protocols] },
  exprType: 'string',
  valueSchema: ({ protocols }) => webAddress.refine(value =>
    protocols.some(protocol => value.toLowerCase().startsWith(`${protocol}://`)), 'Use an allowed web address protocol.')
    .meta({ examples: protocols.map(protocol => `${protocol}://example.test/`) }),
  normalize: raw => typeof raw === 'string' ? raw.trim() : null,
  ai: { description: 'An absolute website address stored as trimmed text.', propsHint: 'Allow HTTPS and HTTP, or select HTTPS only.' },
})
