import { v } from '@oxog/vld'
import { workflowActionSummaryKeysSchema, workflowAssigneeSchema, workflowDataKeySchema, workflowSlaSchema, workflowTextSchema } from '@wrongform/plugin-sdk'
import type { SlaSpec, StepResult, TaskRecord, WorkflowStepDef } from '@wrongform/plugin-sdk'

const approvalDecisions = ['approved', 'rejected', 'changes_requested'] as const
const editableKeys = v.array(workflowDataKeySchema).exactOptional()
const approvalConfig = v.strictObject({
  assignees: v.array(workflowAssigneeSchema).min(1),
  mode: v.union([v.enum(['any', 'all']), v.strictObject({ quorum: v.number().int().positive().max(Number.MAX_SAFE_INTEGER) })]),
  editableKeys, requireComment: v.enum(['never', 'onReject', 'always']), allowDelegate: v.boolean(), allowBulk: v.boolean().exactOptional(),
  summaryKeys: workflowActionSummaryKeysSchema.exactOptional(),
  sla: workflowSlaSchema.exactOptional(),
})
const reviewConfig = v.strictObject({
  keys: editableKeys, message: workflowTextSchema, sla: workflowSlaSchema.exactOptional(),
})
const taskConfig = v.strictObject({
  assignee: workflowAssigneeSchema, checklist: v.array(workflowTextSchema), sla: workflowSlaSchema.exactOptional(),
})
type ApprovalConfig = v.infer<typeof approvalConfig>
type ApprovalDecision = (typeof approvalDecisions)[number]

function complete(outcome: string): StepResult {
  return { complete: { outcome } }
}

function timeout(sla: SlaSpec | undefined, timer: { readonly name: string }): StepResult | undefined {
  if (timer.name === 'timeout' && sla?.onTimeout === 'outcome') return complete('timeout')
}

function outcomes(decisions: readonly string[], sla: SlaSpec | undefined): readonly string[] {
  return sla?.onTimeout === 'outcome' ? [...decisions, 'timeout'] : decisions
}

function approvalDecision(task: TaskRecord): ApprovalDecision | undefined {
  if (task.status !== 'completed') return
  return approvalDecisions.find(decision => decision === task.decision)
}

export const approvalStep = {
  name: 'approval', label: { en: 'Approval', tr: 'Onay' }, icon: 'badge-check', category: 'human', canWait: true,
  configSchema: approvalConfig,
  defaultConfig: { assignees: [{ kind: 'submitter' }], mode: 'any', requireComment: 'never', allowDelegate: true },
  outcomes: config => outcomes(approvalDecisions, config.sla),
  async enter({ config, step }) {
    const { requireComment, editableKeys, sla, allowDelegate, allowBulk, summaryKeys } = config
    return { wait: { tasks: config.assignees.map(assignee => ({
      kind: 'approval', assignee, title: step.name, allowedDecisions: approvalDecisions, allowDelegate,
      ...(allowBulk === true && { allowBulk: true }),
      ...(summaryKeys?.length && { summaryKeys }),
      form: { requireComment, ...(editableKeys && { editableKeys }) }, ...(sla && { sla }),
    })) } }
  },
  async onTaskCompleted({ config }, task, all) {
    const decision = approvalDecision(task)
    if (!decision) return
    const { mode } = config
    if (mode === 'any' || decision === 'changes_requested') return complete(decision)
    const open = all.filter(item => item.status === 'open').length
    const approvals = all.filter(item => approvalDecision(item) === 'approved').length
    if (mode === 'all') {
      if (all.some(item => approvalDecision(item) === 'rejected')) return complete('rejected')
      if (open === 0) return complete('approved')
    } else {
      if (approvals >= mode.quorum) return complete('approved')
      if (approvals + open < mode.quorum) return complete('rejected')
    }
  },
  async onTimer({ config }, timer) { return timeout(config.sla, timer) },
} satisfies WorkflowStepDef<ApprovalConfig>

export const reviewStep = {
  name: 'review', label: { en: 'Request changes', tr: 'Düzeltme iste' }, icon: 'message-square', category: 'human', canWait: true,
  configSchema: reviewConfig,
  defaultConfig: { message: { en: 'Please update your response.', tr: 'Lütfen yanıtınızı güncelleyin.' } },
  outcomes: config => outcomes(['resubmitted'], config.sla),
  async enter({ config, step }) {
    const { message, keys, sla } = config
    return { wait: { tasks: [{
      kind: 'review', assignee: { kind: 'submitter' }, title: step.name, instructions: message,
      ...(keys && { form: { editableKeys: keys } }), ...(sla && { sla }),
      allowedDecisions: ['resubmitted'], allowDelegate: false,
    }] } }
  },
  async onTaskCompleted(_ctx, task) {
    if (task.status === 'completed' && task.decision === 'resubmitted') return complete(task.decision)
  },
  async onTimer({ config }, timer) { return timeout(config.sla, timer) },
} satisfies WorkflowStepDef<v.infer<typeof reviewConfig>>

export const taskStep = {
  name: 'task', label: { en: 'Task', tr: 'Görev' }, icon: 'list-checks', category: 'human', canWait: true,
  configSchema: taskConfig, defaultConfig: { assignee: { kind: 'submitter' }, checklist: [] },
  outcomes: config => outcomes(['done'], config.sla),
  async enter({ config, step }) {
    const { assignee, checklist, sla } = config
    return { wait: { tasks: [{
      kind: 'task', assignee, title: step.name, checklist, ...(sla && { sla }),
      allowedDecisions: ['done'], allowDelegate: true,
    }] } }
  },
  async onTaskCompleted(_ctx, task) {
    if (task.status === 'completed' && task.decision === 'done') return complete(task.decision)
  },
  async onTimer({ config }, timer) { return timeout(config.sla, timer) },
} satisfies WorkflowStepDef<v.infer<typeof taskConfig>>
