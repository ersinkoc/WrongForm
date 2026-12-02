import { v } from '@oxog/vld'
import { localeSchema, pageIdSchema } from '@wrongform/schema'
import { transactionSchema } from '../ops/schemas.js'
import { draftTransactionShape } from './draft-protocol.js'

export const aiGenerationBaseSchema = v.strictObject({
  pageId: pageIdSchema, locale: localeSchema, mode: v.enum(['single', 'wizard']),
})
const approvedTransaction = draftTransactionShape.omit('mode').extend({
  baseRev: v.literal(0), source: v.literal('ai'),
}).refine(value => transactionSchema.safeParse(value).success, 'The proposal transaction has invalid or duplicate operation IDs.')

export const approvedAiFormSchema = v.strictObject({ base: aiGenerationBaseSchema, transaction: approvedTransaction })
export type AiGenerationBase = v.infer<typeof aiGenerationBaseSchema>
export type ApprovedAiForm = v.infer<typeof approvedAiFormSchema>
