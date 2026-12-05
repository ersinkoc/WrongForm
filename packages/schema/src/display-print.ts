import { v } from '@oxog/vld'

const part = v.strictObject({ kind: v.enum(['text', 'strong', 'emphasis']), text: v.string() })

export const displayPrintBlockSchema = v.discriminatedUnion('kind', [
  v.strictObject({ kind: v.literal('heading'), level: v.number().int().min(1).max(4), text: v.string() }),
  v.strictObject({ kind: v.literal('paragraph'), parts: v.array(part) }),
  v.strictObject({ kind: v.literal('callout'), tone: v.enum(['info', 'warning', 'success']), text: v.string() }),
  v.strictObject({ kind: v.literal('divider') }),
  v.strictObject({ kind: v.literal('image'), fileId: v.string().min(1).max(128), alt: v.string(), align: v.enum(['start', 'center', 'end']) }),
])

export type DisplayPrintBlock = v.infer<typeof displayPrintBlockSchema>
