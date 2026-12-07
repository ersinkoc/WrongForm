import { v } from '@oxog/vld'
import { dataKeySchema } from './validators.js'

const planName = v.string().min(1).max(128)
const analysisFileId = v.string().regex(/^fil_[0-9A-HJKMNP-TV-Z]{26}$/u)
const analysisValue = v.union([v.string(), v.number(), v.boolean()])

export const submissionAnalysisPreviewRequestSchema = v.discriminatedUnion('kind', [
  v.strictObject({ kind: v.literal('summary') }),
  v.strictObject({ kind: v.literal('classification') }),
  v.strictObject({ kind: v.literal('extract'), name: planName, fileId: analysisFileId }),
])

const summaryPreview = v.strictObject({ kind: v.literal('summary'), data: v.strictObject({ summary: v.string().min(1).max(16_384) }) })
const classificationPreview = v.strictObject({ kind: v.literal('classification'), data: v.strictObject({ key: v.string().min(1), confidence: v.number().min(0).max(1) }) })

export const submissionTextInsightsSchema = v.array(v.discriminatedUnion('kind', [summaryPreview, classificationPreview])).max(2)
const extractionPreview = v.strictObject({ kind: v.literal('extract'),
  data: v.strictObject({ name: planName, values: v.record(dataKeySchema, analysisValue) }),
})
export const submissionDocumentInsightSchema = extractionPreview.nullable()
export const submissionDocumentInsightQuerySchema = v.strictObject({ name: planName, fileId: analysisFileId })

export const submissionAnalysisPreviewSchema = v.discriminatedUnion('kind', [
  summaryPreview,
  classificationPreview,
  extractionPreview,
])

export type SubmissionAnalysisPreviewRequest = v.infer<typeof submissionAnalysisPreviewRequestSchema>
export type SubmissionAnalysisPreview = v.infer<typeof submissionAnalysisPreviewSchema>
export type SubmissionTextInsights = v.infer<typeof submissionTextInsightsSchema>
export type SubmissionDocumentInsight = v.infer<typeof submissionDocumentInsightSchema>
