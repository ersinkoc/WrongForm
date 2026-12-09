import { v } from '@oxog/vld'
import { formValuesSchema, runtimeConfigSchema, WfError } from '@wrongform/kernel'
import type { WorkflowStepContext, WorkflowTaskRecord, WrongformKernel } from '@wrongform/kernel'
import { durationMilliseconds } from '@wrongform/workflow-engine'
import type { StepResult } from '@wrongform/workflow-engine'

import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { workflowConditionFunctions, workflowConditionLock } from '../scripts/workflow-conditions.js'
import { submissionFunctions } from '../submissions/submission-engine.js'
import { workflowEnvironment } from './environment.js'
import type { WorkflowResponse } from './environment.js'
import type { InvokeWorkflowStep } from './runtime.js'

type Context = WorkflowStepContext<unknown>
type Host = Pick<Context, 'actions' | 'services' | 'resolveAssignees'>

export const workflowStepHandlers = v.object({
  configSchema: runtimeConfigSchema,
  enter: v.custom<(context: Context) => Promise<StepResult>>(value => typeof value === 'function'),
  onTimer: v.custom<(context: Context, timer: { name: string }) => Promise<StepResult | undefined>>(value => typeof value === 'function').exactOptional(),
  onTaskCompleted: v.custom<(context: Context, task: WorkflowTaskRecord, all: readonly WorkflowTaskRecord[]) =>
    Promise<StepResult | undefined>>(value => typeof value === 'function').exactOptional(),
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

export function workflowInvocationContext({ tenantId, step, config, now, signal, run, response, evaluate, bindings }: {
  readonly tenantId: string; readonly step: InvokeWorkflowStep['step']; readonly config: unknown
  readonly now: string; readonly signal: AbortSignal; readonly run: Context['run']; readonly response: WorkflowResponse
  readonly evaluate: Context['evaluate']; readonly bindings: Host
}): Context {
  const { id, formId, values, number, status, tags, assigneeId, versionId, createdAt, updatedAt } = response
  return {
    ...bindings, tenantId, step: pluginStep(step), config, now, signal, run, evaluate,
    submission: { id, formId, values: formValuesSchema.parse(values), number, status, tags, assigneeId, formVersionId: versionId,
      createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() },
    afterDuration(duration) { return new Date(Date.parse(now) + durationMilliseconds(duration)).toISOString() },
  }
}

function timeFor(work: InvokeWorkflowStep['work'], token: InvokeWorkflowStep['token']): string {
  if (work.kind === 'timer') return work.at
  return work.kind === 'task' ? work.occurredAt : token.enteredAt
}

export function createWorkflowStepInvocation(kernel: Pick<WrongformKernel, 'registries' | 'isCurrentPlugin'>, host: (input: InvokeWorkflowStep, evaluate: Context['evaluate']) => Host | Promise<Host>) {
  return async (input: InvokeWorkflowStep): Promise<StepResult | undefined> => {
    const { tx, authority = tx, work, state, step, token, response, signal } = input
    const installed = await effectivePluginInstallations(authority, work.tenantId)
    const definition = kernel.registries.workflowSteps.get(step.type)
    const plugin = definition && installed.get(definition.pluginId)
    const registered = workflowStepHandlers.safeParse(definition)
    if (!plugin || !kernel.isCurrentPlugin?.(plugin.id, plugin.candidate) || !registered.success) {
      throw new WfError('workflow.step_unavailable', 'The workflow step contribution is unavailable')
    }
    const config = registered.data.configSchema.safeParse(step.config)
    if (!config.success) throw new WfError('validation.workflow_step', 'The workflow step settings are invalid')
    if (work.kind === 'timer' && !registered.data.onTimer) return

    const now = timeFor(work, token)
    const [run] = await tx.query(`
      SELECT r.workflow_id AS "workflowId", r.workflow_version AS "workflowVersion", v.script_lock AS "scriptLock"
      FROM core.workflow_runs r JOIN core.workflow_versions v
        ON v.tenant_id = r.tenant_id AND v.workflow_id = r.workflow_id AND v.version = r.workflow_version
      WHERE r.tenant_id = $1 AND r.id = $2
    `, [work.tenantId, work.runId])
    const { scriptLock, ...identity } = v.strictObject({ workflowId: v.string(), workflowVersion: v.number().int().positive(),
      scriptLock: workflowConditionLock.exactOptional() }).parse(run)
    const functions = await workflowConditionFunctions(tx, work.tenantId, submissionFunctions(kernel.registries, new Set(installed.keys())), scriptLock)
    const environment = workflowEnvironment(response, now, functions)
    const evaluate: Context['evaluate'] = source => environment.evaluate(source, state)
    const bindings = await host(input, evaluate)
    const context = workflowInvocationContext({ tenantId: work.tenantId, step, config: config.data, now, signal, response, evaluate, bindings,
      run: { id: work.runId, ...identity, vars: v.record(v.json<Context['run']['vars'][string]>()).parse(state.vars) },
    })
    signal.throwIfAborted()
    switch (work.kind) {
      case 'step': return registered.data.enter(context)
      case 'timer': return registered.data.onTimer?.(context, { name: work.name })
      case 'task': return registered.data.onTaskCompleted?.(context, work.task, work.all)
    }
  }
}
