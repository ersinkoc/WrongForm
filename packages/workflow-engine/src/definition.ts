import { v } from '@oxog/vld'
import { dataKeySchema, exprSchema, nodeTypeSchema, textSchema, workflowStepIdSchema } from '@wrongform/schema'

export const stepIdSchema = workflowStepIdSchema
export const runOutcomeSchema = v.enum(['approved', 'rejected', 'completed', 'cancelled'])

export const workflowTriggerSchema = v.union([
  v.strictObject({ kind: v.literal('submission.created') }),
  v.strictObject({ kind: v.literal('submission.status_changed'), to: v.array(v.string().min(1)).exactOptional() }),
  v.strictObject({ kind: v.literal('manual') }),
  v.strictObject({ kind: nodeTypeSchema, config: v.json<unknown>() }),
])

export const workflowTransitionSchema = v.strictObject({
  on: v.string().min(1),
  when: exprSchema.exactOptional(),
  to: v.union([stepIdSchema, v.literal('$end')]),
  endOutcome: runOutcomeSchema.exactOptional(),
})

export const workflowStepSchema = v.strictObject({
  id: stepIdSchema,
  type: nodeTypeSchema,
  name: textSchema,
  public: v.boolean().exactOptional(),
  config: v.record(v.json<unknown>()),
  transitions: v.array(workflowTransitionSchema),
  position: v.strictObject({ x: v.number().finite(), y: v.number().finite() }).exactOptional(),
})

export const workflowDefinitionSchema = v.strictObject({
  version: v.literal(1),
  trigger: workflowTriggerSchema,
  condition: exprSchema.exactOptional(),
  start: stepIdSchema,
  steps: v.record(stepIdSchema, workflowStepSchema),
  variables: v.array(v.strictObject({ name: dataKeySchema, value: exprSchema })).exactOptional(),
  settings: v.strictObject({
    allowCancel: v.boolean(),
    tracking: v.strictObject({
      enabled: v.boolean(), showSteps: v.enum(['none', 'public', 'all']), notifyStatus: v.boolean().exactOptional(),
    }),
    endStatus: v.strictObject({
      approved: v.string().min(1).exactOptional(), rejected: v.string().min(1).exactOptional(),
      completed: v.string().min(1).exactOptional(), cancelled: v.string().min(1).exactOptional(),
    }).exactOptional(),
  }),
})

export type StepId = v.infer<typeof stepIdSchema>
export type RunOutcome = v.infer<typeof runOutcomeSchema>
export type WorkflowTrigger = v.infer<typeof workflowTriggerSchema>
export type WorkflowTransition = v.infer<typeof workflowTransitionSchema>
export type WorkflowStep = v.infer<typeof workflowStepSchema>
export type WorkflowDefinition = v.infer<typeof workflowDefinitionSchema>
