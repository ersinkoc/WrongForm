import { v } from '@oxog/vld'
import { workflowIdSchema, workflowNameSchema } from './draft-record.js'

export const workflowRunIdSchema = v.string().regex(/^wfr_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const workflowRunAcceptedSchema = v.strictObject({ id: workflowRunIdSchema })
export const workflowRunSummarySchema = v.strictObject({
  id: workflowRunIdSchema, workflowId: workflowIdSchema, name: workflowNameSchema, version: v.number().int().positive(),
  status: v.enum(['running', 'waiting', 'completed', 'cancelled', 'failed']),
  startedAt: v.iso.datetime({ offset: true }), completedAt: v.iso.datetime({ offset: true }).nullable(),
})
export const responseWorkflowsSchema = v.strictObject({
  runs: v.array(workflowRunSummarySchema),
  available: v.array(v.strictObject({ id: workflowIdSchema, name: workflowNameSchema })),
})
export type ResponseWorkflows = v.infer<typeof responseWorkflowsSchema>
