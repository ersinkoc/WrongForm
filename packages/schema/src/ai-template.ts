import { v } from '@oxog/vld'
import { localeSchema } from './validators.js'

const revision = v.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
export const aiTemplateRequest = v.strictObject({
  rev: revision, locale: localeSchema, instruction: v.string().trim().min(1).max(2_000),
})
export const aiTemplateProposal = v.strictObject({ rev: revision, definition: v.record(v.string(), v.json()) })
export type AiTemplateRequest = v.infer<typeof aiTemplateRequest>
export type AiTemplateProposal = v.infer<typeof aiTemplateProposal>
