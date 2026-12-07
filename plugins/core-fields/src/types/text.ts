import { mask, titleCase, unmask } from '@oxog/strkit'
import { v } from '@oxog/vld'
import { defineFieldType } from '@wrongform/plugin-sdk/client'
import { characterLimit, textValue } from './text-value.js'

const propsSchema = v.strictObject({
  maxLength: characterLimit.exactOptional(),
  inputMode: v.enum(['none', 'text', 'decimal', 'numeric', 'tel', 'search', 'email', 'url']).exactOptional(),
  mask: v.string().min(1).refine(pattern => pattern.includes('#'), 'Use # for the input positions.').exactOptional(),
  autocomplete: v.string().exactOptional(),
  transform: v.enum(['none', 'upper', 'lower', 'title']).default('none'),
})
export type ShortTextProps = v.infer<typeof propsSchema>

export const textField = defineFieldType<ShortTextProps, string>({
  ...textValue,
  name: 'text',
  version: 1,
  kind: 'field',
  category: 'basic',
  icon: 'text',
  label: { en: 'Short text', tr: 'Kısa metin' },
  propsSchema,
  defaultProps: { transform: 'none' },
  exprType: 'string',
  normalize(raw, { mask: pattern, transform }) {
    if (typeof raw !== 'string') return null
    let line = raw.replace(/\r\n?|\n/gu, ' ')
    if (pattern) {
      const unmasked = unmask(line, pattern)
      if (mask(unmasked, pattern) === line) line = unmasked
    }
    if (transform === 'upper') line = line.toUpperCase()
    if (transform === 'lower') line = line.toLowerCase()
    if (transform === 'title') line = titleCase(line)
    if (pattern && [...line].length <= maskCapacity(pattern)) return mask(line, pattern)
    return line
  },
  validate(value, props) {
    const issues = textValue.validate(value, props)
    if (!props.mask || mask(unmask(value, props.mask), props.mask) === value) return issues
    return [...issues, {
      code: 'core-fields.text_mask',
      message: { en: 'Use the requested format.', tr: 'İstenen biçimi kullan.' },
    }]
  },
  ai: { digitize: { type: 'text' }, description: 'Single-line text such as a name or reference number.', propsHint: 'Use # for each editable position in a mask.' },
})

function maskCapacity(pattern: string): number {
  return pattern.match(/#/gu)?.length ?? 0
}
