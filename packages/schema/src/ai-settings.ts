import { v } from '@oxog/vld'

export const aiFeatures = [
  'builder.generate', 'builder.edit', 'builder.chat', 'builder.rule', 'builder.lint', 'builder.translate',
  'digitize', 'template.generate', 'submission.extract', 'submission.summarize', 'submission.classify', 'data.ask',
] as const
export const aiFeatureSchema = v.enum(aiFeatures)
export type AiFeature = v.infer<typeof aiFeatureSchema>

export const aiProviderName = v.string().regex(/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9_.-]*$/u).max(180)
export const aiModelId = v.string().trim().min(1).max(240)
export const aiTargetSchema = v.strictObject({ provider: aiProviderName, model: aiModelId })
export const aiFeatureTargetsSchema = v.partialRecord(aiFeatureSchema, aiTargetSchema)
export const aiPiiPolicySchema = v.enum(['off', 'mask', 'block'])
export const aiPrivacySettingsSchema = v.strictObject({
  requireLocalForSubmissionData: v.boolean(), piiPolicy: aiPiiPolicySchema.exactOptional(),
})
