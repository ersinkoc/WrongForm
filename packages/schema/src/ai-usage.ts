import { v } from '@oxog/vld'

export const aiUsageMonthSchema = v.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/u)
export const aiUsageGroupSchema = v.enum(['feature', 'model', 'day'])
const count = v.string().regex(/^(0|[1-9][0-9]{0,39})$/u)
export const aiUsageTotalsSchema = v.strictObject({
  attempts: count, reportedAttempts: count, pricedAttempts: count,
  inputTokens: count, outputTokens: count, costMicros: count,
})
const row = aiUsageTotalsSchema.extend({ key: v.string().min(1), model: v.string().min(1).nullable() })
export const aiUsageReportSchema = v.strictObject({
  period: aiUsageMonthSchema, group: aiUsageGroupSchema, total: aiUsageTotalsSchema, rows: v.array(row).max(100), truncated: v.boolean(),
})

export const platformAiUsageItemSchema = aiUsageTotalsSchema.extend({
  id: v.string().regex(/^tnt_[0-9A-HJKMNP-TV-Z]{26}$/u), name: v.string().min(1),
})
export const platformAiUsageReportSchema = v.strictObject({
  period: aiUsageMonthSchema, total: aiUsageTotalsSchema,
  items: v.array(platformAiUsageItemSchema).max(200), nextCursor: v.string().nullable(),
})

export type AiUsageGroup = v.infer<typeof aiUsageGroupSchema>
export type AiUsageReport = v.infer<typeof aiUsageReportSchema>
export type PlatformAiUsageReport = v.infer<typeof platformAiUsageReportSchema>
