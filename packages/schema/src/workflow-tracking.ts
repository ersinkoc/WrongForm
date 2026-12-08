import { v } from '@oxog/vld'
import { textSchema } from './validators.js'

export const workflowTrackingResponseSchema = v.strictObject({
  number: v.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  submittedAt: v.iso.datetime({ offset: true }),
  status: textSchema,
})
export type WorkflowTrackingResponse = v.infer<typeof workflowTrackingResponseSchema>
