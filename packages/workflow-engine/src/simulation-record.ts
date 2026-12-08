import { v } from '@oxog/vld'
import { formValuesSchema, textSchema } from '@wrongform/schema'
import { runOutcomeSchema, stepIdSchema, workflowDefinitionSchema } from './definition.js'

const time = v.iso.datetime({ offset: true })
const decision = v.enum(['approved', 'rejected', 'changes_requested', 'done', 'resubmitted'])
const step = v.strictObject({ name: textSchema, stepId: stepIdSchema, at: time })
export const workflowSimulationSampleSchema = v.strictObject({
  values: formValuesSchema, submissionId: v.string().min(1).max(64).exactOptional(), startedAt: time, until: time,
  autoApprove: v.boolean(), decisions: v.record(stepIdSchema, decision).exactOptional(),
})
export const workflowSimulationInputSchema = workflowSimulationSampleSchema.extend({ definition: workflowDefinitionSchema })
export const workflowSimulationResultSchema = v.strictObject({
  history: v.array(step.extend({ outcome: v.string() })).max(500),
  active: v.array(step.extend({ status: v.enum(['active', 'waiting']) })).max(500),
  effects: v.array(v.strictObject({ stepId: stepIdSchema, name: textSchema,
    kind: v.enum(['notification', 'document', 'webhook', 'classification', 'response']) })).max(500),
  outcome: runOutcomeSchema.exactOptional(), nextAt: time.exactOptional(), failure: v.string().exactOptional(),
})
export type WorkflowSimulationInput = v.infer<typeof workflowSimulationInputSchema>
export type WorkflowSimulationResult = v.infer<typeof workflowSimulationResultSchema>
