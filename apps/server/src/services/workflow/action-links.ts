import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
import { v } from '@oxog/vld'
import {
  currentKey, digestOpaqueToken, opaqueTokenSchema, tenantIdSchema, WfError, workflowActionContextSchema,
  workflowActionDecisionSchema, workflowActionInputSchema,
} from '@wrongform/kernel'
import type { DatabasePools, InstallationKeySource, SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { workflowTaskIdSchema } from '@wrongform/workflow-engine'
import type { StepResult } from '@wrongform/workflow-engine'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { locateWorkflowActionPlacement } from './action-location.js'
import type { ActionPlacement } from './action-location.js'
import { readWorkflowActionSummary } from './action-summary.js'
import { acceptWorkflowInput } from './dispatch.js'
import { readWorkflowResponse } from './environment.js'
import { currentWorkflowRun, resultAlreadyQueued } from './runtime.js'
import type { InvokeWorkflowStep } from './runtime.js'
import { taskSettings, workflowTaskRecord } from './tasks.js'

const path = '/api/public/v1/actions/{token}'
const bearerPath = '/api/public/v1/workflow-action'
const parameters = [{ in: 'path', name: 'token', required: true, schema: v.string() }] as const
const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' } as const
const rateLimit: NonNullable<HttpRoute['rateLimit']> = ({ clientIp }) => ({
  namespace: 'workflow-action-ip', subject: clientIp ?? 'unavailable', limit: 90, windowMs: 60_000,
})
const owner = v.strictObject({ tenantId: tenantIdSchema, runId: v.string(), taskId: workflowTaskIdSchema })
const taskDetails = v.strictObject({
  tokenId: v.string(), stepId: v.string(), submissionId: v.string(), expiresAt: v.date(),
  number: v.string().regex(/^[1-9][0-9]{0,15}$/u).transform(Number), formTitle: v.string(), workspaceId: v.string(), spec: taskSettings, recipient: v.email(),
})

const unavailable = () => new WfError('workflow.action.not_found', 'The approval link is not available')

function requestProof(masterKey: InstallationKeySource) {
  const key = Buffer.from(hkdfSync('sha256', currentKey(masterKey), 'wrongform', 'wrongform.workflow-action-csrf.v1', 32))
  const bucketMs = 15 * 60_000
  const proof = (digest: string, bucket: number) => createHmac('sha256', key).update(JSON.stringify([digest, bucket])).digest('base64url')
  return {
    issue(digest: string, now: Date) { return proof(digest, Math.floor(now.getTime() / bucketMs)) },
    verify(digest: string, value: string, now: Date) {
      const bucket = Math.floor(now.getTime() / bucketMs)
      const bytes = Buffer.from(value)
      return [bucket, bucket - 1].some(window => timingSafeEqual(bytes, Buffer.from(proof(digest, window))))
    },
  }
}

type ActionOwner = v.infer<typeof owner> & { readonly digest: string }

async function locate(database: Pick<DatabasePools, 'withPlatform'>, { params, request, customDomain }: HttpRequest,
  routed: boolean, mode: 'approve' | 'recover') {
  const token = params.token ?? /^Bearer ([^\s,]+)$/iu.exec(request.headers.get('authorization') ?? '')?.[1]
  if (typeof token !== 'string') throw unavailable()
  const parts = token.split('.')
  const locator = opaqueTokenSchema.safeParse(parts[0])
  if (!locator.success || (mode === 'recover' ? parts.length !== 1 : parts.length !== 2 || !opaqueTokenSchema.safeParse(parts[1]).success)) {
    throw unavailable()
  }
  const digest = digestOpaqueToken(locator.data)
  const placement = await database.withPlatform('tenancy', sql =>
    locateWorkflowActionPlacement(sql, locator.data, digest, customDomain?.tenantId ?? null, routed))
  if (!placement) throw unavailable()
  return { ...placement, digest, authorization: digestOpaqueToken(token) }
}

async function resolveOwner(tx: SqlExecutor, tenantId: string, digest: string): Promise<ActionOwner> {
  const rows = await tx.query(`SELECT tenant_id AS "tenantId", run_id AS "runId", id AS "taskId"
    FROM core.workflow_tasks WHERE tenant_id = $1 AND action_token_hash = $2
      AND kind = 'approval' AND assignee_type = 'email' AND status = 'open'
      AND action_token_expires_at > statement_timestamp()`, [tenantId, digest])
  if (rows.length !== 1) throw unavailable()
  return { ...owner.parse(rows[0]), digest }
}

export async function loadAction(tx: SqlExecutor, { tenantId, runId, taskId, digest }: ActionOwner, lock: boolean, authority = tx, authorization: string | null = null) {
  const [stored] = await tx.query(`
    SELECT task.token_id AS "tokenId", task.step_id AS "stepId", s.id AS "submissionId", s.number::text AS number,
      least(task.action_token_expires_at, task.due_at,
        CASE WHEN $5::text IS NOT NULL THEN task.action_authorization_expires_at END) AS "expiresAt",
      task.spec, f.title AS "formTitle", f.workspace_id AS "workspaceId", task.assignee_id AS recipient
    FROM core.workflow_tasks task
    JOIN core.workflow_runs r ON r.tenant_id = task.tenant_id AND r.id = task.run_id AND r.status IN ('running','waiting')
    JOIN core.submissions s ON s.tenant_id = r.tenant_id AND s.id = r.submission_id
      AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
    JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL AND f.status <> 'archived'
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    JOIN core.tenants t ON t.id = r.tenant_id AND t.status = 'active'
    WHERE task.tenant_id = $1 AND task.run_id = $2 AND task.id = $3 AND task.action_token_hash = $4
      AND task.kind = 'approval' AND task.assignee_type = 'email' AND task.status = 'open'
      AND task.action_token_expires_at > clock_timestamp()
      AND (task.due_at IS NULL OR task.due_at > clock_timestamp())
      AND ($5::text IS NULL OR (task.action_authorization_digest = $5 AND task.action_authorization_expires_at > clock_timestamp()))
      AND NOT EXISTS (
        SELECT 1 FROM core.workflow_run_inputs i WHERE i.tenant_id = r.tenant_id AND i.run_id = r.id
          AND i.input_key IN ('cancel', 'task:' || task.token_id)
      )
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(r.state -> 'tokens') AS entry(token)
        WHERE entry.token ->> 'id' = task.token_id AND entry.token ->> 'stepId' = task.step_id
          AND entry.token ->> 'status' = 'waiting' AND entry.token ->> 'join' IS NULL
      )
    ${lock ? 'FOR UPDATE OF task' : ''}
  `, [tenantId, runId, taskId, digest, authorization])
  if (!stored) throw unavailable()
  const details = taskDetails.parse(stored)
  if (tx !== authority) {
    const [workspace] = await authority.query(`SELECT id FROM core.workspaces
      WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL FOR SHARE`, [tenantId, details.workspaceId])
    if (!workspace) throw unavailable()
  }
  const decisions = details.spec.allowedDecisions.flatMap(value => {
    const parsed = workflowActionDecisionSchema.safeParse(value)
    return parsed.success ? [parsed.data] : []
  })
  if (!decisions.length) throw unavailable()
  return { ...details, decisions, requireComment: details.spec.form?.requireComment ?? 'never' as const }
}

export function createWorkflowActionRoutes(database: Pick<DatabasePools, 'withTenant' | 'withPlatform'>,
  kernel: Pick<WrongformKernel, 'events' | 'requests'>, masterKey: InstallationKeySource,
  invoke: (input: InvokeWorkflowStep) => Promise<StepResult | undefined>,
  content?: Pick<TenantContentRouter, 'read' | 'write'>): readonly HttpRoute[] {
  const outbox = kernel.events.outbox
  if (!outbox) throw new WfError('event.outbox_unavailable', 'Approval links require a transactional outbox')
  const csrf = requestProof(masterKey)

  async function withPlacement<Result>(kind: 'read' | 'write', authority: SqlExecutor, { tenantId, target }: ActionPlacement,
    run: (tx: SqlExecutor) => Promise<Result>) {
    const [current] = await authority.query(`SELECT db_target FROM core.tenants
      WHERE id = $1 AND status = 'active' FOR SHARE`, [tenantId])
    if (current?.db_target !== target) throw unavailable()
    return content ? content[kind](tenantId, authority, run) : run(authority)
  }
  const read: HttpRoute = {
    path, method: 'get', operationId: 'readWorkflowAction', summary: 'Load an external approval decision',
    parameters, rateLimit, responses: { 200: { description: 'Approval context', schema: workflowActionContextSchema }, 404: { description: 'Approval link unavailable' } },
    async handler(event) {
      const placement = await locate(database, event, content !== undefined, 'approve')
      const { tenantId, digest } = placement
      const context = await database.withTenant(tenantId, authority => withPlacement('read', authority, placement, async tx => {
        const identity = await resolveOwner(tx, tenantId, digest)
        const { spec, decisions, requireComment, number, formTitle, expiresAt, submissionId } = await loadAction(tx, identity, false, authority, placement.authorization)
        const summary = await readWorkflowActionSummary(tx, tenantId, submissionId, spec.summaryKeys ?? [])
        return workflowActionContextSchema.parse({ title: spec.title, decisions, requireComment, number, formTitle,
          expiresAt: expiresAt.toISOString(), csrf: csrf.issue(placement.authorization, kernel.requests.require().now), ...(summary.length > 0 && { summary }) })
      }))
      return jsonResponse(context, 200, headers)
    },
  }
  const submit = jsonBodyRoute({
    path, method: 'post', operationId: 'submitWorkflowAction', summary: 'Complete an external approval using its private link',
    parameters, rateLimit, body: workflowActionInputSchema, maxBodyBytes: 16_384,
    responses: { 204: { description: 'Approval decision saved' }, 404: { description: 'Approval link unavailable' } },
  }, async (event, input) => {
    const { request } = event
    if (request.headers.get('origin') !== (event.customDomain?.origin ?? new URL(request.url).origin)) {
      throw new WfError('auth.csrf_invalid', 'The approval request origin is unavailable')
    }
    const placement = await locate(database, event, content !== undefined, 'approve')
    const { tenantId, digest } = placement
    const { now, requestId } = kernel.requests.require()
    if (!csrf.verify(placement.authorization, input.csrf, now)) throw new WfError('auth.csrf_invalid', 'The approval proof is unavailable')
    const origin = { tenantId, requestId, now, actor: { kind: 'system' } as const }
    await outbox.transaction(origin, authority => withPlacement('write', authority, placement, async routed => {
      const tx = routed === authority ? authority : outbox.bind(routed, origin)
      const identity = await resolveOwner(tx, tenantId, digest)
      const { runId, taskId } = identity
      const scope = { tenantId, runId }
      const run = await currentWorkflowRun(tx, scope)
      if (!run) throw unavailable()
      const action = await loadAction(tx, identity, true, authority, placement.authorization)
      const token = run.state.tokens.find(candidate => candidate.id === action.tokenId && candidate.status === 'waiting' && !candidate.join)
      const step = token && run.definition.steps[token.stepId]
      if (!token || step?.id !== action.stepId || step.type !== 'workflow-core-steps/approval' || run.submissionId !== action.submissionId || await resultAlreadyQueued(tx, scope, 'cancel')) {
        throw unavailable()
      }
      const { decision, comment } = input
      if (!action.decisions.includes(decision) || ((action.requireComment === 'always'
        || (action.requireComment === 'onReject' && decision === 'rejected')) && !comment)) {
        throw new WfError('validation.workflow_task_decision', 'Choose an allowed decision and provide the required comment')
      }
      const response = await readWorkflowResponse(tx, tenantId, action.submissionId)
      if (!response) throw unavailable()
      const fields = `id, run_id AS "runId", step_id AS "stepId", status, decision, comment, completed_by AS "completedBy", completed_at AS "completedAt"`
      const [updated] = await tx.query(`
        UPDATE core.workflow_tasks SET status = 'completed', decision = $4, comment = $5, completed_by = id,
          completed_at = statement_timestamp(), action_authorization_nonce = NULL,
          action_authorization_digest = NULL, action_authorization_expires_at = NULL
        WHERE tenant_id = $1 AND run_id = $2 AND id = $3 AND status = 'open' AND action_token_expires_at > clock_timestamp()
          AND (due_at IS NULL OR due_at > clock_timestamp())
          AND action_authorization_digest = $6 AND action_authorization_expires_at > clock_timestamp()
        RETURNING ${fields}
      `, [tenantId, runId, taskId, decision, comment || null, placement.authorization])
      if (!updated) throw unavailable()
      const all = await tx.query(`
        SELECT ${fields} FROM core.workflow_tasks WHERE tenant_id = $1 AND run_id = $2 AND token_id = $3 ORDER BY created_at, id
      `, [tenantId, runId, token.id])
      const task = workflowTaskRecord(updated)
      const occurredAt = task.completedAt ?? now.toISOString()
      const result = await invoke({ tx, response, token, step, state: run.state, signal: request.signal, work: {
        ...scope, kind: 'task', occurredAt, task, all: all.map(workflowTaskRecord),
      } })
      if (result && !await acceptWorkflowInput(tx, scope, 'task:' + token.id, {
        occurredAt, input: { kind: 'stepResult', tokenId: token.id, result, actor: { kind: 'system' } },
      })) throw unavailable()
      request.signal.throwIfAborted()
      await tx.emit('workflow.task.completed', { runId, stepId: step.id, decision }, { subject: { type: 'workflow_task', id: taskId } })
    }))
    return new Response(null, { status: 204, headers })
  })
  const refresh = jsonBodyRoute({
    path: '/api/public/v1/actions/{token}/refresh', method: 'post', operationId: 'refreshWorkflowAction',
    summary: 'Request another authorization for an external approval',
    parameters, maxBodyBytes: 512, body: v.strictObject({}),
    rateLimit: ({ clientIp }) => ({ namespace: 'workflow-action-recovery-ip', subject: clientIp ?? 'unavailable', limit: 30, windowMs: 3_600_000 }),
    responses: { 204: { description: 'Recovery request accepted' }, 429: { description: 'Too many recovery requests' } },
  }, async event => {
    try {
      const placement = await locate(database, event, content !== undefined, 'recover')
      const { tenantId, digest } = placement
      const { requestId, now } = kernel.requests.require()
      const origin = { tenantId, requestId, now, actor: { kind: 'system' } as const }
      await outbox.transaction(origin, authority => withPlacement('write', authority, placement, async routed => {
        const tx = routed === authority ? authority : outbox.bind(routed, origin)
        const identity = await resolveOwner(tx, tenantId, digest)
        const { recipient } = await loadAction(tx, identity, true, authority)
        const windowMs = 3_600_000
        await event.consumeRateLimit({ namespace: 'workflow-action-recovery-task', subject: identity.taskId, limit: 3, windowMs })
        await event.consumeRateLimit({ namespace: 'workflow-action-recovery-recipient', subject: recipient.toLowerCase(), limit: 3, windowMs })
        await tx.emit('core.workflow.action_email_requested', {}, { subject: { type: 'workflow_task', id: identity.taskId } })
      }))
    } catch (error) {
      if (!(error instanceof WfError) || error.code !== 'workflow.action.not_found') throw error
    }
    return new Response(null, { status: 204, headers })
  })
  return [
    { ...read, path: bearerPath, parameters: [], operationId: 'readWorkflowActionWithBearer', summary: 'Load an external approval using its Bearer authorization' },
    { ...submit, path: bearerPath, parameters: [], operationId: 'submitWorkflowActionWithBearer', summary: 'Complete an external approval using its Bearer authorization' },
    { ...refresh, path: `${bearerPath}/refresh`, parameters: [], operationId: 'refreshWorkflowActionWithBearer', summary: 'Request another authorization using the approval locator as a Bearer credential' },
    read, submit, refresh,
  ]
}
