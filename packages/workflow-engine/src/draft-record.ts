import { v } from '@oxog/vld'
import { workflowDefinitionSchema } from './definition.js'

export const workflowIdSchema = v.string().regex(/^wfl_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const workflowNameSchema = v.string().trim().min(1).max(120).refine(value => !value.includes('\0'), 'Invalid workflow name.')
export const workflowSummarySchema = v.strictObject({
  id: workflowIdSchema, name: workflowNameSchema, status: v.enum(['draft', 'published', 'archived']),
  currentVersion: v.number().int().positive().nullable(),
})
export const workflowDraftSchema = workflowSummarySchema.extend({ draft: workflowDefinitionSchema })
export const workflowListSchema = v.strictObject({ items: v.array(workflowSummarySchema), nextCursor: v.string().nullable() })

export type WorkflowSummary = v.infer<typeof workflowSummarySchema>
export type WorkflowDraft = v.infer<typeof workflowDraftSchema>
export type WorkflowList = v.infer<typeof workflowListSchema>
