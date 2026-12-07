import { v } from '@oxog/vld'

import { aiFeatureTargetsSchema, aiModelId, aiPrivacySettingsSchema, aiProviderName, aiTargetSchema, aiTranslationGlossarySchema } from '@wrongform/kernel'

export { aiModelId, aiProviderName }
const pluginId = v.string().regex(/^[a-z][a-z0-9-]{1,39}$/u)
const apiKey = v.string().trim().min(1).max(4_096).refine(value => !/[\r\n\0]/u.test(value), 'Invalid provider key.')
const aiSelectionShape = {
  provider: aiProviderName,
  model: aiModelId,
  fallbackModel: aiModelId.exactOptional(), perFeature: aiFeatureTargetsSchema.exactOptional(),
}
export const aiSelectionSchema = v.strictObject({ ...aiSelectionShape, fallback: aiTargetSchema.exactOptional() })
export const storedAiSelectionSchema = aiSelectionSchema.extend({ glossary: aiTranslationGlossarySchema.exactOptional() })
export const storedAiSettings = v.object({ ai: storedAiSelectionSchema.exactOptional(), aiPrivacy: aiPrivacySettingsSchema.exactOptional() })
export const aiSettingsPatch = v.strictObject({
  selection: v.strictObject({ ...aiSelectionShape, fallback: aiTargetSchema.nullable().exactOptional() }).nullable(),
  apiKey: apiKey.exactOptional(),
  privacy: aiPrivacySettingsSchema.exactOptional(), glossary: aiTranslationGlossarySchema.exactOptional(),
}).refine(value => value.selection !== null || value.apiKey === undefined, 'Choose a provider for the key.')
export const aiProviderSummary = v.strictObject({
  id: aiProviderName, pluginId, name: v.record(v.string(), v.string()), active: v.boolean(),
  key: v.enum(['missing', 'set', 'unavailable']),
})
export const aiQuotaSnapshot = v.strictObject({
  period: v.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/u), usedTokens: v.string().regex(/^\d+$/u),
  limit: v.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable(),
})
export const aiSettingsSchema = v.strictObject({
  selection: aiSelectionSchema.nullable(), providers: v.array(aiProviderSummary), usage: aiQuotaSnapshot,
  privacy: aiPrivacySettingsSchema.exactOptional(), glossary: aiTranslationGlossarySchema.exactOptional(),
})

const model = v.strictObject({
  id: aiModelId, contextTokens: v.number().int().positive().max(Number.MAX_SAFE_INTEGER).exactOptional(),
  vision: v.boolean().exactOptional(), tools: v.boolean().exactOptional(), jsonSchema: v.boolean().exactOptional(),
  local: v.boolean(),
})
export const aiConnectionSchema = v.strictObject({ models: v.array(model).max(10_000), selectedModelAvailable: v.boolean() })
