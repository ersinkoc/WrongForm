import { v } from '@oxog/vld'
import { defineValidator } from '@wrongform/plugin-sdk/client'

const paramsSchema = v.strictObject({ matchCase: v.boolean().default(true) })
export const uniqueInRepeat = defineValidator<v.infer<typeof paramsSchema>>({
  name: 'unique-in-repeat', appliesTo: ['string', 'number'], scope: 'repeat', paramsSchema, messageKey: 'core-validators.unique-in-repeat',
  validate(value, { matchCase }, context) {
    if (typeof value !== 'string' && typeof value !== 'number') return null
    const values = context.siblingValues?.() ?? []
    const compareIgnoringCase = (source: string) => {
      const lower = source.toLowerCase()
      return values.some(other => typeof other === 'string' && other.toLowerCase() === lower)
    }
    const duplicate = typeof value === 'string' && !matchCase ? compareIgnoringCase(value) : values.includes(value)
    return duplicate ? { code: 'core-validators.unique-in-repeat',
      message: { en: 'Use a different answer in each row.', tr: 'Her satırda farklı bir cevap kullan.' } } : null
  },
  ai: { description: 'Requires this answer to be unique across the active rows of the same repeat group.' },
})
