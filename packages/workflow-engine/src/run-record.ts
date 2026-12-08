import { v } from '@oxog/vld'
import { dataKeySchema, textSchema, workflowStepIdSchema } from '@wrongform/schema'
import { workflowIdSchema, workflowNameSchema } from './draft-record.js'

export const workflowRunIdSchema = v.string().regex(/^wfr_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const workflowRunAcceptedSchema = v.strictObject({ id: workflowRunIdSchema })
export const workflowRunSummarySchema = v.strictObject({
  id: workflowRunIdSchema, workflowId: workflowIdSchema, name: workflowNameSchema, version: v.number().int().positive(),
  status: v.enum(['running', 'waiting', 'completed', 'cancelled', 'failed']),
  startedAt: v.iso.datetime({ offset: true }), completedAt: v.iso.datetime({ offset: true }).nullable(),
  retryable: v.boolean().exactOptional(),
  cancellable: v.boolean().exactOptional(),
})
export const responseWorkflowsSchema = v.strictObject({
  runs: v.array(workflowRunSummarySchema),
  available: v.array(v.strictObject({ id: workflowIdSchema, name: workflowNameSchema })),
})
export type ResponseWorkflows = v.infer<typeof responseWorkflowsSchema>

const timelineStep = v.strictObject({ name: textSchema, stepId: workflowStepIdSchema, tokenId: v.string(), at: v.iso.datetime({ offset: true }) })
export const workflowRunTimelineSchema = v.strictObject({
  history: v.array(timelineStep.extend({ outcome: v.string() })).max(500),
  active: v.array(timelineStep.extend({ status: v.enum(['active', 'waiting']) })).max(500),
  failure: v.strictObject({ name: textSchema, code: v.string() }).exactOptional(),
})
export type WorkflowRunTimeline = v.infer<typeof workflowRunTimelineSchema>

export const workflowTaskIdSchema = v.string().regex(/^wft_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const workflowBatchApprovalSchema = v.strictObject({
  taskIds: v.array(workflowTaskIdSchema).min(1).max(50).refine(ids => new Set(ids).size === ids.length, 'Choose distinct tasks.'),
})
export type WorkflowBatchApproval = v.infer<typeof workflowBatchApprovalSchema>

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

export const workflowTaskListSchema = v.strictObject({
  items: v.array(v.strictObject({
    id: workflowTaskIdSchema, runId: workflowRunIdSchema, submissionId: v.string(), formId: v.string(), name: workflowNameSchema,
    title: v.record(v.string()), formTitle: v.string().exactOptional(),
    responseNumber: v.number().int().positive().max(Number.MAX_SAFE_INTEGER).exactOptional(), allowedDecisions: v.array(taskDecisions),
    requireComment: v.enum(['never', 'onReject', 'always']), createdAt: v.iso.datetime({ offset: true }),
    canDelegate: v.boolean().exactOptional(),
    canApproveInBatch: v.literal(true).exactOptional(),
    completion: v.strictObject({ decision: taskDecisions, at: v.iso.datetime({ offset: true }) }).exactOptional(),
    editableKeys: v.array(dataKeySchema).exactOptional(),
    remindedAt: v.iso.datetime({ offset: true }).nullable().exactOptional(),
    dueAt: v.iso.datetime({ offset: true }).nullable().exactOptional(),
  })),
  forms: v.array(v.strictObject({ id: v.string(), title: v.string() })).max(200).exactOptional(),
})
export type WorkflowTaskList = v.infer<typeof workflowTaskListSchema>
export type WorkflowTaskDecision = v.infer<typeof workflowTaskDecisionSchema>
