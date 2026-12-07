import { v } from '@oxog/vld'
import { localeSchema, nodeIdSchema } from './validators.js'

export const aiFormReviewCategory = v.enum(['validation', 'clarity', 'privacy', 'accessibility', 'structure'])
export const aiFormReviewSeverity = v.enum(['info', 'warning'])
export const aiFormReviewField = v.enum(['label', 'description'])
export const aiFormReviewMessage = v.string().trim().min(1).max(500)
export const aiFormReviewText = v.string().trim().min(1).max(1_000)
export const maxAiFormReviewSuggestions = 20

const revision = v.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const captionEdit = v.strictObject({
  kind: v.literal('node.set'), nodeId: nodeIdSchema, path: v.tuple([aiFormReviewField, localeSchema]), value: aiFormReviewText,
})
export const aiFormReviewRequest = v.strictObject({ rev: revision, locale: localeSchema })
export const aiFormReviewSuggestion = v.strictObject({
  id: v.string().regex(/^review-[0-9]+$/u), category: aiFormReviewCategory, severity: aiFormReviewSeverity,
  message: aiFormReviewMessage, nodeId: nodeIdSchema.exactOptional(), ops: v.tuple([captionEdit]).exactOptional(),
})
export const aiFormReview = v.strictObject({
  rev: revision, suggestions: v.array(aiFormReviewSuggestion).max(maxAiFormReviewSuggestions),
})
export type AiFormReviewRequest = v.infer<typeof aiFormReviewRequest>
export type AiFormReview = v.infer<typeof aiFormReview>
export type AiFormReviewSuggestion = v.infer<typeof aiFormReviewSuggestion>
