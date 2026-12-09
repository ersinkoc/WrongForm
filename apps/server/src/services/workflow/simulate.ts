import { v } from '@oxog/vld'
import type { ExprFunctionDef, ExprValue } from '@wrongform/engine'
import { formValuesSchema, migrateSchema, WfError } from '@wrongform/kernel'
import type { TenantContentReader, WorkflowStepContext, WrongformKernel } from '@wrongform/kernel'
import { simulateWorkflow, workflowSimulationInputSchema, workflowSimulationResultSchema } from '@wrongform/workflow-engine'
import type { SimulationPlan, TaskSpec, WorkflowSimulationInput, WorkflowSimulationResult } from '@wrongform/workflow-engine'
import { formIdSchema } from '../../api/schemas/forms.js'
import { maxRespondentSubmissionBytes } from '../../api/schemas/respondent.js'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import { requireFormPermission, withFormReadScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { activeWorkflowConditions, workflowConditionFunctions } from '../scripts/workflow-conditions.js'
import { submissionFunctions } from '../submissions/submission-engine.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { readWorkflowResponse, workflowEnvironment } from './environment.js'
import type { WorkflowResponse } from './environment.js'
import { workflowTaskDueAt } from './sla.js'
import { workflowInvocationContext, workflowStepHandlers } from './step-execution.js'
import { checkWorkflowPublication } from './validation.js'

const responseValues = v.record(v.json<ExprValue>())
const patchRecord = v.object({
  status: v.string().exactOptional(), tags: v.array(v.string()).exactOptional(),
  values: responseValues.exactOptional(), assigneeId: v.string().nullable().exactOptional(),
})
const dayMs = 86_400_000
const fakeUser = 'usr_simulation'

type Context = WorkflowStepContext<unknown>
type Effect = WorkflowSimulationResult['effects'][number]

function unavailable(): never {
  throw new WfError('validation.workflow_simulation_step', 'This step cannot be simulated')
}

async function runScenario(input: WorkflowSimulationInput, tenantId: string, initial: WorkflowResponse,
  registries: WrongformKernel['registries'], functions: ReadonlyMap<string, ExprFunctionDef>, signal: AbortSignal,
  deadline: (task: TaskSpec, start: string) => Promise<string | undefined>) {
  let response = initial
  const effects: Effect[] = []
  const { definition: draft, startedAt, until, decisions, autoApprove } = input
  const simulation = await simulateWorkflow(draft, {
    startedAt, until,
    evaluate: (source, scope, now) => workflowEnvironment(response, now, functions).evaluate(source, scope),
    async enter(step, _token, state, now): Promise<SimulationPlan> {
      signal.throwIfAborted()
      const entry = registries.workflowSteps.get(step.type)
      if (entry?.pluginId !== 'workflow-core-steps') return unavailable()
      const handlers = workflowStepHandlers.parse(entry)
      const config = handlers.configSchema.safeParse(step.config)
      if (!config.success) return unavailable()
      const effect = (kind: Effect['kind']) => effects.push({ name: step.name, stepId: step.id, kind })
      const bindings: Pick<Context, 'actions' | 'services' | 'resolveAssignees'> = {
        actions: {
          async notify() { effect('notification'); return true },
          async generateDocument() { effect('document'); return true },
          async postWebhook() { effect('webhook'); return true },
          async classify() { effect('classification'); return response.classification },
        },
        services: {
          notify: { send: unavailable }, documents: { generate: unavailable }, net: { fetch: unavailable },
          secrets: { get: unavailable }, ai: { chat: unavailable },
          submissions: {
            get: unavailable, list: unavailable, addNote: unavailable,
            async update(id, patch) {
              if (id !== response.id) return unavailable()
              const { values, status, tags, assigneeId } = patchRecord.parse(patch)
              response = { ...response, values: { ...response.values, ...values }, status: status ?? response.status,
                tags: tags ?? response.tags, assigneeId: assigneeId === undefined ? response.assigneeId : assigneeId }
              effect('response')
              return { id, status: response.status, assigneeId: response.assigneeId, tags: response.tags,
                formId: response.formId, formVersionId: response.versionId, number: response.number,
                createdAt: response.createdAt.toISOString(), updatedAt: now, values: formValuesSchema.parse(response.values), meta: {} }
            },
          },
        },
        async resolveAssignees() { return [{ kind: 'user', userId: fakeUser }] },
      }
      const context = (at: string) => workflowInvocationContext({ tenantId, step, bindings, config: config.data, now: at, signal, response,
        run: { id: 'simulation', workflowId: 'simulation', workflowVersion: 1, vars: v.record(v.json<Context['run']['vars'][string]>()).parse(state.vars) },
        evaluate: source => workflowEnvironment(response, at, functions).evaluate(source, state),
      })
      const result = await handlers.enter(context(now))
      if (!('wait' in result)) return { result }
      const allowed = result.wait.tasks?.flatMap(task => task.allowedDecisions) ?? []
      const outcome = decisions?.[step.id] ?? (autoApprove ? allowed[0] : undefined)
      if (outcome) {
        if (!allowed.includes(outcome)) throw new WfError('validation.workflow_task_decision', 'Choose an outcome supported by the simulated task')
        return { result, resume: { at: now, result: { complete: { outcome } } } }
      }
      const timed = result.wait.tasks?.find(task => task.sla?.onTimeout === 'outcome')
      const dueAt = timed && await deadline(timed, now)
      const timer = result.wait.timers?.[0] ?? (dueAt && { name: 'timeout', at: dueAt })
      if (timer && handlers.onTimer) {
        const next = await handlers.onTimer(context(timer.at), timer)
        if (next && !('wait' in next)) return { result, resume: { at: timer.at, result: next } }
      }
      return { result }
    },
  })
  const { state, nextAt } = simulation
  const name = (id: string) => draft.steps[id]?.name ?? { en: id }
  return workflowSimulationResultSchema.parse({
    history: state.history.map(({ stepId, outcome, at }) => ({ name: name(stepId), stepId, outcome, at })),
    active: state.tokens.map(({ stepId, status, enteredAt }) => ({ name: name(stepId), stepId, status, at: enteredAt })),
    effects, ...(state.outcome && { outcome: state.outcome }), ...(nextAt && { nextAt }), ...(state.failure && { failure: state.failure.code }),
  })
}

export function createWorkflowSimulationRoute(kernel: TenantManagementKernel & Pick<WrongformKernel, 'registries' | 'isCurrentPlugin'>,
  content?: Pick<TenantContentReader, 'read'>) {
  const withScope = withFormReadScope(kernel, content)
  return jsonBodyRoute({
    path: '/api/v1/forms/{id}/workflow-simulation', method: 'post', operationId: 'simulateFormWorkflow',
    summary: 'Simulate a workflow draft with a virtual clock', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: formIdSchema }],
    body: workflowSimulationInputSchema, maxBodyBytes: maxRespondentSubmissionBytes,
    responses: { 200: { description: 'Simulated steps and effects', schema: workflowSimulationResultSchema } },
  }, async ({ request, params }, input) => {
    const id = formIdSchema.parse(params.id)
    const period = Date.parse(input.until) - Date.parse(input.startedAt)
    if (period < 0 || period > 366 * dayMs) throw new WfError('validation.workflow_simulation_time', 'Choose a test clock within one year of its start')
    const simulation = await withScope(async (tx, scope, authority) => {
      const form = await loadForm(tx, scope, id, 'workflows:manage', false, authority)
      const [row] = await tx.query(`SELECT COALESCE(v.schema, f.draft_schema) AS schema
        FROM core.forms f
        LEFT JOIN core.form_versions v ON v.tenant_id = f.tenant_id AND v.form_id = f.id AND v.id = f.current_version_id
        WHERE f.tenant_id = $1 AND f.id = $2`, [scope.tenantId, id])
      const source = migrateSchema(row?.schema)
      if (!source.success) throw new WfError('db.invalid_form_schema', 'The form schema is not available')
      const installed = await effectivePluginInstallations(authority, scope.tenantId)
      const enabled = new Set(installed.keys())
      const core = installed.get('workflow-core-steps')
      if (!core || !kernel.isCurrentPlugin?.(core.id, core.candidate) || Object.values(input.definition.steps)
        .some(step => kernel.registries.workflowSteps.get(step.type)?.pluginId !== 'workflow-core-steps')) return unavailable()
      const conditions = await activeWorkflowConditions(tx, scope.tenantId)
      const checked = checkWorkflowPublication(input.definition, source.data, kernel.registries, enabled, conditions)
      if (!checked.success) throw new WfError('validation.workflow_publication', 'The workflow has publication issues', {
        issues: checked.error.map(issue => ({ ...issue, path: [...issue.path], message: issue.code })),
      })
      let sample: WorkflowResponse | undefined
      if (input.submissionId) {
        requireFormPermission(scope, 'submissions:read', form.workspaceId)
        sample = await readWorkflowResponse(tx, scope.tenantId, submissionIdSchema.parse(input.submissionId))
        if (sample?.formId !== form.id) throw new WfError('submissions.not_found', 'The sample response was not found')
      }
      const [organization] = await authority.query("SELECT COALESCE(settings ->> 'timezone', 'UTC') AS timezone FROM core.tenants WHERE id = $1", [scope.tenantId])
      const timestamp = new Date(input.startedAt)
      const initial: WorkflowResponse = { ...(sample ?? { id: 'simulation', formId: form.id, workspaceId: form.workspaceId, number: 1,
        versionId: form.currentVersionId ?? 'simulation', status: source.data.settings.statuses[0]?.key ?? 'new', tags: [], assigneeId: null,
        createdAt: timestamp, updatedAt: timestamp, classification: null, statuses: source.data.settings.statuses, schema: source.data,
        values: {},
      }), timezone: v.string().parse(organization?.timezone), values: { ...sample?.values, ...responseValues.parse(input.values) } }
      const builtins = submissionFunctions(kernel.registries, new Set([...enabled].filter(id => id === 'core-functions')))
      const functions = await workflowConditionFunctions(tx, scope.tenantId, builtins, checked.scriptLock)
      return runScenario(input, scope.tenantId, initial, kernel.registries, functions, request.signal,
        (task, start) => workflowTaskDueAt(tx, scope.tenantId, task, start))
    })
    return jsonResponse(simulation, 200,
      { 'Cache-Control': 'no-store' })
  })
}
