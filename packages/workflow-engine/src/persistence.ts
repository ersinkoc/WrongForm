import { v } from '@oxog/vld'
import { textSchema, workflowActionSummaryKeysSchema, workflowAssigneeSchema, workflowSlaSchema } from '@wrongform/schema'
import { runOutcomeSchema, stepIdSchema } from './definition.js'
import type { RunInput, RunState, TaskSpec } from './reduce.js'
import { maxWorkflowEntries } from './tokens.js'

const tokenId = v.string().regex(/^tok_[1-9][0-9]{0,2}$/u)
const time = v.iso.datetime({ offset: true })
const jsonRecord = v.record(v.json())
const actor = v.union([
  v.strictObject({ kind: v.literal('system') }),
  v.strictObject({ kind: v.enum(['user', 'respondent', 'apiKey', 'plugin']), id: v.string().min(1) }),
])
const branch = v.strictObject({ branchOf: tokenId, branch: stepIdSchema })
const token = v.strictObject({
  id: tokenId, stepId: stepIdSchema, status: v.enum(['active', 'waiting']), enteredAt: time,
  branchOf: tokenId.exactOptional(), branch: stepIdSchema.exactOptional(), join: v.literal('all').exactOptional(),
})
const history = v.strictObject({
  stepId: stepIdSchema, tokenId, outcome: v.string().min(1), data: jsonRecord.exactOptional(),
  at: time, actor: actor.exactOptional(),
})
const branches = v.array(stepIdSchema).min(2).max(maxWorkflowEntries)
const failureCode = v.enum(['workflow.missing_step', 'workflow.no_transition', 'workflow.entry_limit', 'workflow.expression_error',
  'workflow.invalid_parallel', 'workflow.invalid_join', 'workflow.unjoined_branch', 'workflow.step_failed', 'workflow.no_assignees', 'workflow.calendar_unavailable', 'workflow.no_editable_fields'])
const stateShape = v.strictObject({
  tokens: v.array(token).max(maxWorkflowEntries),
  forks: v.array(v.strictObject({ id: tokenId, branches, parent: branch.exactOptional() })).max(maxWorkflowEntries),
  history: v.array(history).max(maxWorkflowEntries),
  vars: jsonRecord, entries: v.number().int().min(0).max(maxWorkflowEntries),
  outcome: runOutcomeSchema.exactOptional(),
  failure: v.strictObject({ code: failureCode, stepId: stepIdSchema, retryable: v.literal(true).exactOptional() }).exactOptional(),
})
const task = v.strictObject({
  kind: v.enum(['approval', 'review', 'task']), assignee: workflowAssigneeSchema,
  dueAt: time.exactOptional(), sla: workflowSlaSchema.exactOptional(), checklist: v.array(textSchema).exactOptional(),
  title: textSchema, instructions: textSchema.exactOptional(),
  form: v.strictObject({ editableKeys: v.array(v.string()).exactOptional(),
    requireComment: v.enum(['never', 'onReject', 'always']).exactOptional() }).exactOptional(),
  allowedDecisions: v.array(v.string().min(1)), allowDelegate: v.boolean(), allowBulk: v.boolean().exactOptional(), summaryKeys: workflowActionSummaryKeysSchema.exactOptional(),
})
export const workflowTaskSpecSchema = v.custom<TaskSpec>(value => task.safeParse(value).success)

const result = v.union([
  v.strictObject({ complete: v.strictObject({ outcome: v.string().min(1), data: jsonRecord.exactOptional() }) }),
  v.strictObject({ wait: v.strictObject({ tasks: v.array(task).exactOptional(), events: v.array(v.string()).exactOptional(),
    timers: v.array(v.strictObject({ name: v.string().min(1), at: time })).exactOptional() }) }),
  v.strictObject({ fork: v.strictObject({ branches }) }),
  v.strictObject({ join: v.strictObject({ mode: v.enum(['all', 'any']), branches }) }),
])
const inputShape = v.union([
  v.strictObject({ kind: v.literal('start') }),
  v.strictObject({ kind: v.literal('cancel'), actor }),
  v.strictObject({ kind: v.literal('stepFailed'), tokenId, reason: v.enum(['workflow.no_assignees', 'workflow.calendar_unavailable', 'workflow.no_editable_fields']).exactOptional() }),
  v.strictObject({ kind: v.literal('stepResult'), tokenId, result, actor: actor.exactOptional() }),
])

export const workflowRunStateSchema = v.custom<RunState>(value => stateShape.safeParse(value).success)
export const workflowRunInputSchema = v.custom<RunInput>(value => inputShape.safeParse(value).success)
