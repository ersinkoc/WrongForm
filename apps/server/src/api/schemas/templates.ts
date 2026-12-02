import { v } from '@oxog/vld'
import { formSchema } from '@wrongform/kernel'

export const templateIdSchema = v.string().max(128).regex(/^[A-Za-z0-9_-]+$/u)
export const templateSummarySchema = v.strictObject({
  id: templateIdSchema, name: v.string(), category: v.string(), locale: v.string(), source: v.enum(['system', 'tenant']),
})
export const templateDetailSchema = templateSummarySchema.extend({ schema: formSchema })
export const templatePageSchema = v.strictObject({ items: v.array(templateSummarySchema), nextCursor: v.string().nullable() })
