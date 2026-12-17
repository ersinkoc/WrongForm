import { v } from '@oxog/vld'
import { analyzeForm, expectedType, expressionChildren, inspectExpression, parseExpression } from '@wrongform/engine'
import type { ExprBinding, ExpressionScope } from '@wrongform/engine'
import { runtimeConfigSchema, workflowActionSummaryKeysSchema } from '@wrongform/kernel'
import type { formSchema, WrongformKernel } from '@wrongform/kernel'
import { validateWorkflowDefinition } from '@wrongform/workflow-engine'
import type { WorkflowDefinition, WorkflowIssue, WorkflowStep, WorkflowStepAnalysis } from '@wrongform/workflow-engine'
import { enabledFields, enabledFunctions, engineFields } from '../builder-catalog/contributions.js'
import { tenantConditionExpressionSignature } from '../scripts/workflow-conditions.js'
import type { WorkflowConditionLock } from '../scripts/workflow-conditions.js'
import { workflowSummaryFields } from './action-summary.js'
import { workflowNotifyConfig } from './notify-action.js'

type Form = v.infer<typeof formSchema>
const names = v.array(v.string().min(1))
const paths = v.array(v.union([v.string(), v.number()]))
const issues = v.array(v.object({ code: v.string().min(1), path: paths.exactOptional() }))
const topology = v.union([v.strictObject({ parallel: names }), v.strictObject({ join: names })])
const methods = v.object({
  fullName: v.string().min(1), configSchema: runtimeConfigSchema, category: v.enum(['human', 'automatic', 'control']),
  canWait: v.boolean().exactOptional(),
  outcomes: v.union([names, v.custom<(config: unknown, context: { classificationLabels: readonly string[] }) => unknown>(
    candidate => typeof candidate === 'function')]),
  branches: v.custom<(config: unknown) => unknown>(candidate => typeof candidate === 'function').exactOptional(),
  validate: v.custom<(config: unknown, definition: WorkflowDefinition) => unknown>(candidate => typeof candidate === 'function').exactOptional(),
})
const triggerDefinition = v.object({ fullName: v.string().min(1), configSchema: runtimeConfigSchema })

function stepInfo(contribution: unknown, step: WorkflowStep, definition: WorkflowDefinition, classificationLabels: readonly string[]): WorkflowStepAnalysis | undefined {
  const descriptor = methods.safeParse(contribution)
  if (!descriptor.success) return
  const { configSchema, category, canWait, outcomes, branches, validate } = descriptor.data
  const waiting = canWait ?? category === 'human'
  const config = configSchema.safeParse(step.config)
  if (!config.success) return {
    outcomes: [], canWait: waiting, issues: config.error.issues.map(issue => ({
      code: 'workflow.invalid_step_config', path: issue.path.map(segment => typeof segment === 'number' ? segment : String(segment)),
    })),
  }
  try {
    const declared = names.parse(typeof outcomes === 'function' ? outcomes(config.data, { classificationLabels }) : outcomes)
    const control = branches ? topology.parse(branches(config.data)) : undefined
    const diagnostics = validate ? issues.parse(validate(config.data, definition)).map(issue => ({ code: issue.code, path: issue.path ?? [] })) : []
    return { outcomes: declared, canWait: waiting, ...control, issues: diagnostics }
  } catch {
    return { outcomes: [], canWait: waiting, issues: [{ code: 'workflow.step_check_failed', path: [] }] }
  }
}

function expressionScope(form: Form, workflow: WorkflowDefinition, registries: WrongformKernel['registries'], enabled: ReadonlySet<string>): ExpressionScope {
  const fields = engineFields(enabledFields(registries, enabled))
  const functions = new Map([...enabledFunctions(registries, enabled)].map(([name, item]) => [name, item.signature]))
  const analysis = analyzeForm(form, { fields, functions })
  const roots = new Map<string, ExprBinding>()
  for (const node of Object.values(form.nodes)) {
    if (node.kind === 'field' || node.kind === 'repeat') {
      roots.set(node.key, { type: (analysis.success && analysis.data.types.get(node.id + '.value')) || 'unknown' })
    }
  }
  const context = new Map<string, ExprBinding>([
    ['now', { type: 'datetime' }], ['today', { type: 'date' }],
    ['submission', { type: 'record', members: new Map<string, ExprBinding>([
      ['number', { type: 'number' }], ['status', { type: 'string' }], ['createdAt', { type: 'datetime' }],
      ['tags', { type: { kind: 'list', item: 'string' } }],
      ['ai', { type: { kind: 'record', fields: { classification: 'unknown' } } }],
    ]) }],
    ['run', { type: 'record', members: new Map([['vars', { type: 'record',
      members: new Map(workflow.variables?.map(variable => [variable.name, { type: 'unknown' as const }])),
    }]]) }],
    ['step', { type: 'record', members: new Map(Object.keys(workflow.steps).map(id => [id, {
      type: { kind: 'record', fields: { outcome: 'string', data: 'record', completedBy: 'string' } },
    }])) }],
  ])
  return { roots, context, functions }
}

export function checkWorkflowPublication(workflow: WorkflowDefinition, form: Form, registries: WrongformKernel['registries'], enabled: ReadonlySet<string>,
  conditions: WorkflowConditionLock = {}) {
  const scope = expressionScope(form, workflow, registries, enabled)
  const conditionFunctions = new Map(scope.functions)
  for (const name of Object.keys(conditions)) {
    if (!conditionFunctions.has(name)) conditionFunctions.set(name, tenantConditionExpressionSignature)
  }
  const scriptLock: WorkflowConditionLock = {}
  const classificationLabels = form.settings.ai?.classify?.labels.map(label => label.key) ?? []
  const steps = new Map(registries.workflowSteps.list({ pluginIds: [...enabled] }).map(value => [value.fullName, value]))
  const triggers = new Map(registries.workflowTriggers.list({ pluginIds: [...enabled] }).map(value => [value.fullName, value]))
  const validated = validateWorkflowDefinition(workflow, {
    step: (step, definition) => stepInfo(steps.get(step.type), step, definition, classificationLabels),
    expression(source, { expected }) {
      const parsed = parseExpression(source)
      if (!parsed.success) return parsed.error.map(issue => ({ code: issue.code, path: [] }))
      const diagnostics: WorkflowIssue[] = []
      if (expected === 'boolean') {
        const nodes = [parsed.data]
        for (let node = nodes.pop(); node; node = nodes.pop()) {
          if (node.kind === 'call' && Object.hasOwn(conditions, node.name)) {
            const revision = conditions[node.name]
            if (scope.functions?.has(node.name)) diagnostics.push({ code: 'expr.tenant_script_conflict', path: [] })
            else if (revision) scriptLock[node.name] = revision
          }
          nodes.push(...expressionChildren(node))
        }
      }
      const { binding } = inspectExpression(parsed.data, expected === 'boolean' ? { ...scope, functions: conditionFunctions } : scope, issue => {
        if (issue.severity === 'error') diagnostics.push({ code: issue.code, path: [] })
      })
      if (expected === 'boolean' && expectedType(binding.type, 'boolean')?.severity === 'error') {
        diagnostics.push({ code: 'expr.type', path: [] })
      }
      return diagnostics
    },
    trigger(trigger) {
      if (!('config' in trigger)) return []
      const plugin = triggerDefinition.safeParse(triggers.get(trigger.kind))
      if (!plugin.success) return [{ code: 'workflow.unknown_trigger', path: ['kind'] }]
      return plugin.data.configSchema.safeParse(trigger.config).success ? [] : [{ code: 'workflow.invalid_trigger', path: ['config'] }]
    },
  })
  const statuses = new Set(form.settings.statuses.map(status => status.key))
  const diagnostics: WorkflowIssue[] = Object.entries(workflow.settings.endStatus ?? {}).flatMap(([outcome, status]) =>
    status === undefined || statuses.has(status) ? [] : [{ code: 'workflow.invalid_end_status', path: ['settings', 'endStatus', outcome] }])
  const summaries = workflowSummaryFields(form)
  for (const step of Object.values(workflow.steps)) {
    if (step.type === 'workflow-core-steps/ai-classify' && !classificationLabels.length) {
      diagnostics.push({ code: 'workflow.classification_labels_required', path: ['steps', step.id, 'config'] })
    }
    if (step.type === 'workflow-core-steps/notify' && !workflowNotifyConfig.safeParse(step.config).success) {
      const address = ['steps', step.id, 'config']
      diagnostics.push(step.config.channel === 'slack'
        ? { code: 'workflow.invalid_slack_notification', path: address }
        : { code: 'workflow.member_recipients_required', path: [...address, 'recipients'] })
    }
    if (step.type !== 'workflow-core-steps/approval') continue
    const keys = workflowActionSummaryKeysSchema.safeParse(step.config.summaryKeys).data ?? []
    keys.forEach((key, index) => {
      if (!summaries.has(key)) diagnostics.push({ code: 'workflow.summary_field_unavailable', path: ['steps', step.id, 'config', 'summaryKeys', index] })
    })
  }
  if (diagnostics.length === 0) return validated.success ? { ...validated, scriptLock } : validated
  return { success: false as const, error: [...(validated.success ? [] : validated.error), ...diagnostics] }
}
