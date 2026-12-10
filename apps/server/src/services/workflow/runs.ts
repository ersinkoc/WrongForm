import { v } from '@oxog/vld'
import { newId, WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import {
  responseWorkflowsSchema, retryFailedStep, workflowDefinitionSchema, workflowIdSchema, workflowNameSchema, workflowRunAcceptedSchema, workflowRunIdSchema, workflowRunStateSchema, workflowRunSummarySchema, workflowRunTimelineSchema,
} from '@wrongform/workflow-engine'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { requireFormPermission, requireFormWorkspace, withFormReadScope, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { workflowConditionLock } from '../scripts/workflow-conditions.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { acceptWorkflowInput } from './dispatch.js'
import { readWorkflowResponse } from './environment.js'
import { canRunWorkflow } from './host.js'
import { currentWorkflowRun, resultAlreadyQueued } from './runtime.js'
import { startWorkflowRun } from './triggers.js'

const path = '/api/v1/submissions/{id}/workflow-runs'
const runPath = '/api/v1/workflow-runs/{id}'
const runIdParameter = { in: 'path', name: 'id', required: true, schema: workflowRunIdSchema } as const satisfies HttpParameter
const idParameter = { in: 'path', name: 'id', required: true, schema: submissionIdSchema } as const satisfies HttpParameter
const noStore = { 'Cache-Control': 'no-store' }
const publication = v.strictObject({ id: workflowIdSchema, name: workflowNameSchema, version: v.number().int().positive(),
  definition: workflowDefinitionSchema, scriptLock: workflowConditionLock.exactOptional() })
const recovery = v.strictObject({ status: workflowRunSummarySchema.shape.status, submissionId: submissionIdSchema,
  state: workflowRunStateSchema, definition: workflowDefinitionSchema })
const runRow = workflowRunSummarySchema.extend({ startedAt: v.date(), completedAt: v.date().nullable() })

async function readScopedResponse(tx: SqlExecutor, scope: FormScope, submissionId: string, authority: SqlExecutor, lockWorkspace = false) {
  const response = await readWorkflowResponse(tx, scope.tenantId, submissionId, false, authority)
  if (!response) throw new WfError('submissions.not_found', 'The response was not found')
  requireFormPermission(scope, 'submissions:read', response.workspaceId)
  requireFormPermission(scope, 'workflows:manage', response.workspaceId)
  if (authority !== tx) await requireFormWorkspace(authority, scope, 'submissions:read', response.workspaceId, lockWorkspace)
  return response
}

async function manualPublications(tx: SqlExecutor, tenantId: string, formId: string, id?: string) {
  const rows = await tx.query(`
    SELECT w.id, w.name, v.version, v.definition, v.script_lock AS "scriptLock"
    FROM core.workflows w JOIN core.workflow_versions v
      ON v.tenant_id = w.tenant_id AND v.workflow_id = w.id AND v.version = w.current_version
    WHERE w.tenant_id = $1 AND w.form_id = $2 AND w.status = 'published'
      AND v.definition #>> '{trigger,kind}' = 'manual' AND ($3::text IS NULL OR w.id = $3)
    ORDER BY w.name, w.id LIMIT 50 ${id === undefined ? '' : 'FOR SHARE OF w'}
  `, [tenantId, formId, id ?? null])
  return rows.map(row => publication.parse(row))
}

export function createResponseWorkflowRoutes(kernel: TenantManagementKernel & Pick<WrongformKernel, 'registries'>,
  content?: Pick<TenantContentRouter, 'read'> & Partial<Pick<TenantContentRouter, 'write'>>): readonly HttpRoute[] {
  const withScope = withFormScope(kernel, content)
  const read = withFormReadScope(kernel, content)
  return [{
    path, method: 'get', operationId: 'listResponseWorkflows', summary: 'List recent workflows and available manual workflows for a response',
    authentication: 'required', parameters: [idParameter],
    responses: { 200: { description: 'Recent runs and available workflows', schema: responseWorkflowsSchema } },
    async handler({ params }) {
      const submissionId = submissionIdSchema.parse(params.id)
      const result = await read(async (tx, scope, authority) => {
        const { formId } = await readScopedResponse(tx, scope, submissionId, authority)
        const rows = await tx.query(`
          SELECT r.id, w.id AS "workflowId", w.name, r.workflow_version AS version, r.status, r.started_at AS "startedAt", r.completed_at AS "completedAt",
            r.status = 'failed' AND COALESCE(r.state #>> '{failure,retryable}' = 'true', false)
              AND NOT EXISTS (SELECT 1 FROM core.workflow_run_inputs i
                WHERE i.tenant_id = r.tenant_id AND i.run_id = r.id AND i.input_key = 'cancel') AS retryable,
            r.status IN ('running','waiting') AND COALESCE((v.definition #>> '{settings,allowCancel}')::boolean, false)
              AND NOT EXISTS (SELECT 1 FROM core.workflow_run_inputs i
                WHERE i.tenant_id = r.tenant_id AND i.run_id = r.id AND i.input_key = 'cancel') AS cancellable
          FROM core.workflow_runs r JOIN core.workflows w ON w.tenant_id = r.tenant_id AND w.id = r.workflow_id AND w.form_id = $3
          JOIN core.workflow_versions v ON v.tenant_id = r.tenant_id AND v.workflow_id = r.workflow_id AND v.version = r.workflow_version
          WHERE r.tenant_id = $1 AND r.submission_id = $2
          ORDER BY r.started_at DESC, r.id DESC LIMIT 50
        `, [scope.tenantId, submissionId, formId])
        const runs = rows.map(row => {
          const { startedAt, completedAt, ...run } = runRow.parse(row)
          return { ...run, startedAt: startedAt.toISOString(), completedAt: completedAt?.toISOString() ?? null }
        })
        const available = (await manualPublications(tx, scope.tenantId, formId))
          .filter(row => canRunWorkflow(row.definition)).map(({ id, name }) => ({ id, name }))
        return { runs, available }
      })
      return jsonResponse(responseWorkflowsSchema.parse(result), 200, noStore)
    },
  }, jsonBodyRoute({
    path, method: 'post', operationId: 'startResponseWorkflow', summary: 'Start a published manual workflow for a response',
    authentication: 'required', parameters: [idParameter, idempotencyKey], body: v.strictObject({ workflowId: workflowIdSchema }), maxBodyBytes: 1_024,
    responses: { 202: { description: 'Workflow start accepted', schema: workflowRunAcceptedSchema } },
  }, async ({ request, params }, { workflowId }) => {
    const submissionId = submissionIdSchema.parse(params.id)
    const result = await withScope(async (tx, scope, authority) => {
      const response = await readScopedResponse(tx, scope, submissionId, authority, true)
      return replayCreation(tx, { tenantId: scope.tenantId, actorId: scope.actor.id, operation: 'workflow.run.create' },
        request.headers.get('idempotency-key'), [submissionId, workflowId], workflowRunAcceptedSchema, async () => {
          const [current] = await manualPublications(tx, scope.tenantId, response.formId, workflowId)
          if (!current) throw new WfError('workflow.not_found', 'A published manual workflow was not found')
          if (!canRunWorkflow(current.definition)) throw new WfError('validation.workflow_unavailable', 'This workflow uses an unavailable step')
          const id = await startWorkflowRun(tx, scope.tenantId, response, current, newId('req'), scope.now.toISOString(), kernel.registries, authority)
          if (!id) throw new WfError('validation.workflow_condition', 'This response does not match the workflow condition')
          return { id }
        })
    })
    return jsonResponse(result, 202, noStore)
  }), {
    path: runPath, method: 'get', operationId: 'getWorkflowRunTimeline', summary: 'Read a workflow run’s timeline',
    authentication: 'required', parameters: [runIdParameter],
    responses: { 200: { description: 'Completed and active workflow steps', schema: workflowRunTimelineSchema } },
    async handler({ params }) {
      const runId = workflowRunIdSchema.parse(params.id)
      const timeline = await read(async (tx, scope, authority) => {
        const [raw] = await tx.query(`
          SELECT r.submission_id AS "submissionId", r.state, v.definition
          FROM core.workflow_runs r JOIN core.workflow_versions v
            ON v.tenant_id = r.tenant_id AND v.workflow_id = r.workflow_id AND v.version = r.workflow_version
          WHERE r.tenant_id = $1 AND r.id = $2
        `, [scope.tenantId, runId])
        if (typeof raw?.submissionId !== 'string') throw new WfError('workflow.run.not_found', 'The workflow run was not found')
        await readScopedResponse(tx, scope, raw.submissionId, authority)
        const state = workflowRunStateSchema.parse(raw.state)
        const definition = workflowDefinitionSchema.parse(raw.definition)
        const name = (id: string) => definition.steps[id]?.name ?? { en: id }
        return {
          history: state.history.map(({ stepId, tokenId, outcome, at }) => ({ name: name(stepId), stepId, tokenId, outcome, at })),
          active: state.tokens.map(({ stepId, id, status, enteredAt }) => ({ name: name(stepId), stepId, tokenId: id, status, at: enteredAt })),
          ...(state.failure && { failure: { name: name(state.failure.stepId), code: state.failure.code } }),
        }
      })
      return jsonResponse(workflowRunTimelineSchema.parse(timeline), 200, noStore)
    },
  }, jsonBodyRoute({
    path: `${runPath}/retry`, method: 'post', operationId: 'retryWorkflowStep', summary: 'Retry the failed step of a workflow run',
    authentication: 'required', parameters: [runIdParameter, idempotencyKey],
    body: v.strictObject({}), maxBodyBytes: 16,
    responses: { 202: { description: 'Step retry accepted', schema: workflowRunAcceptedSchema } },
  }, async ({ request, params }) => {
    const runId = workflowRunIdSchema.parse(params.id)
    const accepted = await withScope(async (tx, scope, authority) => {
      const { tenantId, actor, now } = scope
      const [reference] = await tx.query(`SELECT submission_id AS "submissionId" FROM core.workflow_runs
        WHERE tenant_id = $1 AND id = $2`, [tenantId, runId])
      if (typeof reference?.submissionId !== 'string') throw new WfError('workflow.run.not_found', 'The workflow run was not found')
      const submissionId = reference.submissionId
      await readScopedResponse(tx, scope, submissionId, authority, true)
      return replayCreation(tx, { tenantId, actorId: actor.id, operation: 'workflow.run.retry' },
        request.headers.get('idempotency-key'), [runId], workflowRunAcceptedSchema, async () => {
          const [row] = await tx.query(`SELECT r.status, r.submission_id AS "submissionId", r.state, v.definition
            FROM core.workflow_runs r JOIN core.workflow_versions v
              ON v.tenant_id = r.tenant_id AND v.workflow_id = r.workflow_id AND v.version = r.workflow_version
            WHERE r.tenant_id = $1 AND r.id = $2 FOR UPDATE OF r`, [tenantId, runId])
          if (!row) throw new WfError('workflow.run.not_found', 'The workflow run was not found')
          const { state, definition, status } = recovery.parse(row)
          const runScope = { tenantId, runId }
          const resume = status === 'failed' && canRunWorkflow(definition) ? retryFailedStep(definition, state, now.toISOString()) : undefined
          const next = resume?.effects[0]
          if (!resume || next?.kind !== 'enterStep' || await resultAlreadyQueued(tx, runScope, 'cancel')) {
            throw new WfError('conflict.workflow_retry_unavailable', 'This workflow step is not available for retry')
          }
          request.signal.throwIfAborted()
          await tx.query(`UPDATE core.workflow_run_inputs SET processed_at = statement_timestamp()
            WHERE tenant_id = $1 AND run_id = $2 AND processed_at IS NULL`, [tenantId, runId])
          await tx.query(`UPDATE core.workflow_runs SET status = 'running', state = $3::jsonb, completed_at = NULL
            WHERE tenant_id = $1 AND id = $2`, [tenantId, runId, { ...workflowRunStateSchema.parse(resume.state) }])
          const subject = { type: 'workflow_run', id: runId }
          await tx.emit('core.workflow.step_requested', { tokenId: next.tokenId, stepId: next.stepId }, { subject })
          await tx.emit('workflow.run.retried', { submissionId, stepId: next.stepId }, { subject })
          return { id: runId }
        })
    })
    return jsonResponse(accepted, 202, noStore)
  }), jsonBodyRoute({
    path: `${runPath}/cancel`, method: 'post', operationId: 'cancelWorkflowRun',
    summary: 'Cancel an active workflow run', authentication: 'required',
    parameters: [runIdParameter],
    body: v.strictObject({}), maxBodyBytes: 16,
    responses: { 202: { description: 'Cancellation accepted', schema: workflowRunAcceptedSchema } },
  }, async ({ request, params }) => {
    const runId = workflowRunIdSchema.parse(params.id)
    await withScope(async (tx, scope, authority) => {
      const { tenantId, actor, now } = scope
      const [reference] = await tx.query(`
        SELECT submission_id AS "submissionId" FROM core.workflow_runs WHERE tenant_id = $1 AND id = $2
      `, [tenantId, runId])
      if (typeof reference?.submissionId !== 'string') throw new WfError('workflow.run.not_found', 'The workflow run was not found')
      await readScopedResponse(tx, scope, reference.submissionId, authority, true)
      const runScope = { tenantId, runId }
      const run = await currentWorkflowRun(tx, runScope)
      if (!run) {
        const [current] = await tx.query('SELECT status FROM core.workflow_runs WHERE tenant_id = $1 AND id = $2', [tenantId, runId])
        if (current?.status === 'cancelled') return
        throw new WfError('conflict.workflow_run_closed', 'The workflow run has already finished')
      }
      if (!run.definition.settings.allowCancel) throw new WfError('conflict.workflow_cancel_disabled', 'The published workflow does not allow cancellation')
      request.signal.throwIfAborted()
      await acceptWorkflowInput(tx, runScope, 'cancel', { occurredAt: now.toISOString(), input: { kind: 'cancel', actor } })
    })
    return jsonResponse({ id: runId }, 202, noStore)
  })]
}
