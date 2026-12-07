import { v } from '@oxog/vld'
import { formValuesSchema, runtimeConfigSchema, WfError } from '@wrongform/kernel'
import type { WorkflowStepContext, WrongformKernel } from '@wrongform/kernel'
import { durationMilliseconds } from '@wrongform/workflow-engine'
import type { StepResult } from '@wrongform/workflow-engine'

import { workflowEnvironment, workflowFunctions } from './environment.js'
import type { InvokeWorkflowStep } from './runtime.js'

type Context = WorkflowStepContext<unknown>
type Host = Pick<Context, 'actions' | 'services' | 'resolveAssignees'>

const contribution = v.object({
  configSchema: runtimeConfigSchema,
  enter: v.custom<(context: Context) => Promise<StepResult>>(value => typeof value === 'function'),
  onTimer: v.custom<(context: Context, timer: { name: string }) => Promise<StepResult | undefined>>(value => typeof value === 'function').exactOptional(),
})

function pluginStep(step: InvokeWorkflowStep['step']): Context['step'] {
  const { public: visible, position, transitions, ...required } = step
  return {
    ...required,
    ...(visible !== undefined && { public: visible }),
    ...(position !== undefined && { position }),
    transitions: transitions.map(({ when, endOutcome, ...transition }) => ({
      ...transition, ...(when !== undefined && { when }), ...(endOutcome !== undefined && { endOutcome }),
    })),
  }
}

function timeFor(work: InvokeWorkflowStep['work'], token: InvokeWorkflowStep['token']): string {
  return work.kind === 'timer' ? work.at : token.enteredAt
}

export function createWorkflowStepInvocation(registries: WrongformKernel['registries'], host: (input: InvokeWorkflowStep, evaluate: Context['evaluate']) => Host | Promise<Host>) {
  return async (input: InvokeWorkflowStep): Promise<StepResult | undefined> => {
    const { tx, work, state, step, token, response, signal } = input
    const enabled = await registries.workflowSteps.forTenant(work.tenantId)
    const registered = contribution.safeParse(enabled.find(definition => definition.fullName === step.type))
    if (!registered.success) throw new WfError('workflow.step_unavailable', 'The workflow step contribution is unavailable')
    const config = registered.data.configSchema.safeParse(step.config)
    if (!config.success) throw new WfError('validation.workflow_step', 'The workflow step settings are invalid')
    if (work.kind === 'timer' && !registered.data.onTimer) return

    const now = timeFor(work, token)
    const functions = await workflowFunctions(tx, work.tenantId, registries)
    const environment = workflowEnvironment(response, now, functions)
    const [run] = await tx.query(`
      SELECT workflow_id AS "workflowId", workflow_version AS "workflowVersion" FROM core.workflow_runs
      WHERE tenant_id = $1 AND id = $2
    `, [work.tenantId, work.runId])
    const identity = v.strictObject({ workflowId: v.string(), workflowVersion: v.number().int().positive() }).parse(run)
    const evaluate: Context['evaluate'] = source => environment.evaluate(source, state)
    const bindings = await host(input, evaluate)
    const { id, formId, values, number, status, tags, assigneeId, versionId, createdAt, updatedAt } = response
    const context: Context = {
      ...bindings, tenantId: work.tenantId, step: pluginStep(step), config: config.data, now, signal,
      run: { id: work.runId, ...identity, vars: v.record(v.json<Context['run']['vars'][string]>()).parse(state.vars) },
      submission: { id, formId, values: formValuesSchema.parse(values), number, status, tags, assigneeId, formVersionId: versionId, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() },
      evaluate,
      afterDuration(duration) { return new Date(Date.parse(now) + durationMilliseconds(duration)).toISOString() },
    }
    signal.throwIfAborted()
    return work.kind === 'step' ? registered.data.enter(context) : registered.data.onTimer?.(context, { name: work.name })
  }
}
