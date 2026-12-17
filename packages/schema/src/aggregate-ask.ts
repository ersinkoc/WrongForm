import { v } from '@oxog/vld'

export const askAggregateInputSchema = v.strictObject({ question: v.string().trim().min(1).max(4_000) })
export const aggregateChartSchema = v.enum(['bar', 'line', 'pie', 'table'])
export const aggregateTitle = v.string().trim().min(1).max(160)
export const aggregateAnswer = v.string().trim().min(1).max(3_000)
const columnSchema = v.strictObject({
  key: v.string().min(1), label: v.string(), role: v.enum(['dimension', 'metric']),
})
const cell = v.union([v.number(), v.string(), v.boolean(), v.null()])

export const sealedAggregatePlanSchema = v.strictObject({
  keyVersion: v.number().int().min(1).max(2_147_483_647),
  ciphertext: v.string().min(1).max(24_576).regex(/^[A-Za-z0-9_-]+$/u),
})
export const aggregateReportSchema = v.strictObject({
  title: aggregateTitle, chart: aggregateChartSchema,
  columns: v.array(columnSchema).min(1).max(10), rows: v.array(v.record(v.string(), cell)).max(100),
  suppressed: v.boolean(),
})
export type AskAggregateInput = v.infer<typeof askAggregateInputSchema>
export type SealedAggregatePlan = v.infer<typeof sealedAggregatePlanSchema>
export type AskAggregateResponse = v.infer<typeof aggregateReportSchema> & {
  readonly answer: v.infer<typeof aggregateAnswer>
  readonly pin?: SealedAggregatePlan
}
export const askAggregateResponseSchema: v.Schema<AskAggregateResponse, unknown, unknown> = aggregateReportSchema.extend({
  answer: aggregateAnswer, pin: sealedAggregatePlanSchema.exactOptional(),
})
