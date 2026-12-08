import { v } from '@oxog/vld'
import { textSchema } from './validators.js'

export const workflowActionDecisionSchema = v.enum(['approved', 'rejected', 'changes_requested'])
export const workflowActionProofSchema = v.string().regex(/^[A-Za-z0-9_-]{43}$/u)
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
})

export type WorkflowActionContext = v.infer<typeof workflowActionContextSchema>
export type WorkflowActionInput = v.infer<typeof workflowActionInputSchema>
