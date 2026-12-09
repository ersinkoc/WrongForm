import { v } from '@oxog/vld'
import { can, newId, webhookEndpointSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, EventConsumers, SqlExecutor, WorkflowStepContext, WrongformKernel } from '@wrongform/kernel'
import { requireTenantJobPermissions } from '../tenancy/job-identity.js'
import { webhookTargetHash } from '../webhooks/target.js'
import { workflowStepDeferred } from './deferred.js'
import { acceptWorkflowInput } from './dispatch.js'
import { readWorkflowResponse } from './environment.js'
import { currentWorkflowRun, resultAlreadyQueued } from './runtime.js'
import type { InvokeWorkflowStep } from './runtime.js'
import { directWebhookFields, readWorkflowWebhookFields } from './webhook-fields.js'

export const registeredWebhookConfig = v.strictObject({ url: webhookEndpointSchema, payload: directWebhookFields.exactOptional() })
const target = v.strictObject({ id: v.string(), url: v.string() })
const webhookRequest = v.strictObject({ runId: v.string(), tokenId: v.string() })
const publisherId = v.string().regex(/^(?:usr|key)_[0-9A-HJKMNP-TV-Z]{26}$/u)
const revision = v.string().regex(/^[0-9]+$/u)
const workflowPermissions = new Set(['submissions:read', 'workflows:manage', 'webhooks:manage'])

export async function activeWorkflowWebhook(tx: SqlExecutor, tenantId: string, formId: string, url: string) {
  const [record] = await tx.query(`
    SELECT id, url FROM core.webhooks
    WHERE tenant_id = $1 AND url = $2 AND status = 'active' AND (form_ids IS NULL OR $3 = ANY(form_ids))
    ORDER BY id LIMIT 1
  `, [tenantId, url, formId])
  return record && target.parse(record)
}

type Action = WorkflowStepContext<unknown>['actions']['postWebhook']

export async function planWorkflowWebhook(input: InvokeWorkflowStep, request: Parameters<Action>[0]): Promise<boolean> {
  const { work, token, tx, response } = input
  const config = registeredWebhookConfig.safeParse(input.step.config).data
  if (work.kind !== 'step' || !config || request.secretRef !== undefined || request.url !== config.url) return false
  const endpoint = await activeWorkflowWebhook(tx, work.tenantId, response.formId, config.url)
  if (!endpoint) return false
  const content = config.payload && (await tx.query(
    'SELECT content_revision::text AS revision FROM core.submissions WHERE tenant_id = $1 AND id = $2',
    [work.tenantId, response.id],
  ))[0]
  const pinnedRevision = revision.safeParse(content?.revision).data
  if (config.payload && pinnedRevision === undefined) return false
  const id = newId('dlv')
  const [saved] = await tx.query(`
    INSERT INTO core.workflow_webhook_requests (id, tenant_id, run_id, token_id, webhook_id, target_hash, content_revision)
    VALUES ($1,$2,$3,$4,$5,$6,$7::bigint) ON CONFLICT (tenant_id, run_id, token_id) DO NOTHING RETURNING id
  `, [id, work.tenantId, work.runId, token.id, endpoint.id, webhookTargetHash(endpoint.url), pinnedRevision ?? null])
  if (saved) await tx.emit('core.workflow.webhook_requested', { runId: work.runId, tokenId: token.id },
    { subject: { type: 'workflow_webhook_request', id } })
  throw workflowStepDeferred
}

type WebhookWorker = Pick<WrongformKernel, 'requests' | 'services' | 'secrets'>

async function sendWorkflowWebhook(kernel: WebhookWorker, tx: SqlExecutor, input: {
  readonly tenantId: string; readonly endpoint: v.infer<typeof target>; readonly deliveryId: string;
  readonly body: unknown; readonly now: Date; readonly signal: AbortSignal
}) {
  const { tenantId, endpoint, deliveryId, body, now, signal } = input
  const secret = await kernel.secrets?.getWithin(tx, { tenantId, owner: 'webhooks', name: endpoint.id })
  const sender = kernel.services.webhookSender
  if (!secret || !sender) return false
  const actor = { kind: 'plugin', id: 'webhooks' } as const
  const result = await kernel.requests.run({
    tenantId, actor, requestId: deliveryId, now, locale: 'en', permissions: { tenant: new Set(), workspaces: new Map() },
  }, () => sender({ endpoint: endpoint.url, secret, body: JSON.stringify(body), webhookId: endpoint.id,
    deliveryId, eventType: 'workflow.webhook', timestamp: String(Math.floor(now.getTime() / 1_000)) },
  AbortSignal.any([signal, AbortSignal.timeout(10_000)]))).catch(() => undefined)
  signal.throwIfAborted()
  return result !== undefined && result.status >= 200 && result.status < 300
}

export function registerWorkflowWebhookDelivery({ database, kernel, consumers }: {
  readonly database: Pick<DatabasePools, 'withPlatform'>
  readonly kernel: WebhookWorker
  readonly consumers: EventConsumers
}) {
  return consumers.registerCore('core.workflow.webhook_requested', 'deliver-workflow-webhook', async (event, { transaction, signal, now, auditTransaction: authority = transaction }) => {
    const { tenantId, subject } = event
    if (!tenantId || subject.type !== 'workflow_webhook_request') return
    const { runId, tokenId } = webhookRequest.parse(event.data)
    const scope = { tenantId, runId }
    const current = await currentWorkflowRun(transaction, scope)
    const token = current?.state.tokens.find(entry => entry.id === tokenId && entry.status === 'active')
    const step = token && current?.definition.steps[token.stepId]
    if (!current || !token || step?.type !== 'workflow-core-steps/webhook'
      || await resultAlreadyQueued(transaction, scope, 'cancel') || await resultAlreadyQueued(transaction, scope, 'enter:' + tokenId)) return
    const response = await readWorkflowResponse(transaction, tenantId, current.submissionId, true, authority)
    if (!response) return
    if (authority !== transaction) {
      const [workspace] = await authority.query(`SELECT id FROM core.workspaces
        WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL FOR SHARE`, [tenantId, response.workspaceId])
      if (!workspace) return
    }
    const { url: stepUrl, payload } = registeredWebhookConfig.parse(step.config)
    const [endpoint] = await transaction.query(`
      SELECT w.id, w.url, version.published_by AS publisher, request.content_revision::text AS "contentRevision"
      FROM core.workflow_webhook_requests request
      JOIN core.workflow_runs r ON r.tenant_id = request.tenant_id AND r.id = request.run_id
      JOIN core.workflow_versions version ON version.tenant_id = r.tenant_id AND version.workflow_id = r.workflow_id AND version.version = r.workflow_version
      JOIN core.webhooks w ON w.tenant_id = request.tenant_id AND w.id = request.webhook_id
      WHERE request.tenant_id = $1 AND request.id = $2 AND request.run_id = $3 AND request.token_id = $4
        AND w.status = 'active' AND (w.form_ids IS NULL OR $5 = ANY(w.form_ids))
        AND request.target_hash = $6
      FOR SHARE OF w
    `, [tenantId, subject.id, runId, tokenId, response.formId, webhookTargetHash(stepUrl)])
    const publisher = publisherId.safeParse(endpoint?.publisher).data
    const registered = target.safeParse({ id: endpoint?.id, url: endpoint?.url }).data
    let delivered = false
    if (publisher && registered?.url === stepUrl) {
      const actor = { kind: publisher.startsWith('usr_') ? 'user' : 'apiKey', id: publisher } as const
      const permissions = await requireTenantJobPermissions(database, authority,
        { tenantId, actor, requestId: event.id, now }, workflowPermissions).catch((error: unknown) => {
        if (error instanceof WfError && ['auth.forbidden', 'tenant.not_found', 'tenant.suspended'].includes(error.code)) return undefined
        throw error
      })
      if (permissions && can(permissions, 'webhooks:manage') && can(permissions, 'submissions:read', { workspaceId: response.workspaceId })
        && can(permissions, 'workflows:manage', { workspaceId: response.workspaceId })) {
        const pinnedRevision = revision.safeParse(endpoint?.contentRevision).data
        const body = payload ? (pinnedRevision && await readWorkflowWebhookFields(
          transaction, tenantId, response.id, pinnedRevision, Object.keys(payload),
        )) : { submissionId: response.id }
        if (body) delivered = await sendWorkflowWebhook(kernel, authority, {
          tenantId, endpoint: registered, deliveryId: subject.id, body, now, signal,
        })
      }
    }
    await acceptWorkflowInput(transaction, scope, 'enter:' + tokenId, {
      occurredAt: now.toISOString(), input: { kind: 'stepResult', tokenId, result: { complete: { outcome: delivered ? 'ok' : 'failed' } } },
    })
  })
}
