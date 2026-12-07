import { v } from '@oxog/vld'
import { localeSchema } from './validators.js'

const revision = v.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const translationId = v.string().min(1).max(512)
export const maxAiTranslationSources = 512
export const maxAiTranslationRows = 1_024
const targetLocales = v.array(localeSchema).min(1).max(4)
  .refine(items => new Set(items).size === items.length, 'Choose each target language once.')
const sourceIds = v.array(translationId).min(1).max(maxAiTranslationSources)
  .refine(items => new Set(items).size === items.length, 'Choose each source text once.')

export const aiTranslationRequest = v.strictObject({ rev: revision, targetLocales, sourceIds: sourceIds.exactOptional() })
export const aiTranslationProposal = v.strictObject({ rev: revision, rows: v.array(v.strictObject({
  id: translationId, locale: localeSchema, text: v.string().min(1).max(16_384),
})).max(maxAiTranslationRows) })
const glossaryEntry = v.strictObject({
  source: v.string().trim().min(1).max(200), target: v.string().trim().min(1).max(200), locale: localeSchema,
})
type GlossaryEntry = v.infer<typeof glossaryEntry>
export const aiTranslationGlossarySchema: v.Schema<GlossaryEntry[], unknown, unknown> = v.array(glossaryEntry).max(100)
  .refine(items => new Set(items.map(({ source, locale }) => JSON.stringify([locale, source.normalize()]))).size === items.length,
    'Choose one preferred translation per term and target language.')

export type AiTranslationRequest = v.infer<typeof aiTranslationRequest>
export type AiTranslationProposal = v.infer<typeof aiTranslationProposal>
export type AiTranslationGlossary = v.infer<typeof aiTranslationGlossarySchema>
