import { v } from '@oxog/vld'
import { textSchema } from './validators.js'

export const workflowTrackingStepSchema = v.strictObject({
  name: textSchema, at: v.iso.datetime({ offset: true }), status: v.enum(['completed', 'active', 'waiting']),
})
export const workflowTrackingResponseSchema = v.strictObject({
  number: v.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  submittedAt: v.iso.datetime({ offset: true }),
  status: textSchema,
  steps: v.array(workflowTrackingStepSchema).max(100).exactOptional(),
  correctionPending: v.literal(true).exactOptional(),
})
export type WorkflowTrackingResponse = v.infer<typeof workflowTrackingResponseSchema>
