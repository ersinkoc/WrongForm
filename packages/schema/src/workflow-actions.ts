import { v } from '@oxog/vld'
import { dataKeySchema, textSchema } from './validators.js'

export const workflowActionDecisionSchema = v.enum(['approved', 'rejected', 'changes_requested'])
export const workflowActionProofSchema = v.string().regex(/^[A-Za-z0-9_-]{43}$/u)
export const workflowActionSummaryKeysSchema = v.array(dataKeySchema).max(12)
  .refine(keys => keys.length === new Set(keys).size, 'Select distinct summary fields.')
export const workflowActionSummaryValueSchema = v.union([v.string().max(512), v.number().finite(), v.boolean()])
export const workflowActionInputSchema = v.strictObject({
  decision: workflowActionDecisionSchema,
  comment: v.string().trim().max(4000).exactOptional(),
  csrf: workflowActionProofSchema,
})

export const workflowActionContextSchema = v.strictObject({
  title: textSchema,
  formTitle: v.string().min(1).max(200),
  number: v.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  decisions: v.array(workflowActionDecisionSchema).min(1).max(3),
  requireComment: v.enum(['never', 'onReject', 'always']),
  csrf: workflowActionProofSchema,
  expiresAt: v.iso.datetime({ offset: true }),
  summary: v.array(v.strictObject({ label: textSchema, value: workflowActionSummaryValueSchema })).max(12).exactOptional(),
})

export type WorkflowActionContext = v.infer<typeof workflowActionContextSchema>
export type WorkflowActionInput = v.infer<typeof workflowActionInputSchema>

export const workflowTaskIdSchema = v.string().regex(/^wft_[0-9A-HJKMNP-TV-Z]{26}$/u)

const taskDecisions = v.enum(['approved', 'rejected', 'changes_requested', 'done', 'resubmitted'])
export const workflowTaskDecisionSchema = v.strictObject({
  decision: taskDecisions, comment: v.string().trim().max(4_000).exactOptional(),
  values: v.record(v.json<unknown>()).exactOptional(),
})
export const workflowTaskFilterFields = {
  status: v.enum(['open', 'completed']),
  formId: v.string().regex(/^frm_[0-9A-HJKMNP-TV-Z]{26}$/u),
  deadline: v.enum(['soon', 'none']),
} as const
export const workflowTaskFiltersSchema = v.strictObject({
  status: workflowTaskFilterFields.status.exactOptional(),
  formId: workflowTaskFilterFields.formId.exactOptional(),
  deadline: workflowTaskFilterFields.deadline.exactOptional(),
})
export type WorkflowTaskFilters = v.infer<typeof workflowTaskFiltersSchema>

export type WorkflowTaskDecision = v.infer<typeof workflowTaskDecisionSchema>
