import { v } from '@oxog/vld'
import { createOpaqueToken, createWebhookPortPolicy, newId, WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { createWebhookSchema, issuedWebhookSchema, patchWebhookSchema, webhookIdSchema, webhookSchema, webhooksPageSchema } from '../../api/schemas/webhooks.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { checkRevision, etagHeader, ifMatch, recordTag, revisionColumn, versioned } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'

const path = '/api/v1/webhooks'
const detail = `${path}/{id}` as const
const noStore = { 'Cache-Control': 'no-store' }
const columns = 'id, name, url, events, form_ids AS "formIds", status, created_at AS "createdAt", updated_at AS "updatedAt"'
const key: HttpParameter = { in: 'path', name: 'id', required: true, schema: webhookIdSchema }
const archived: HttpParameter = { in: 'query', name: 'archived', required: false, schema: v.enum(['true', 'false']) }
const response = { 200: { description: 'Webhook endpoint settings', schema: webhookSchema, headers: etagHeader } }
const rowSchema = webhookSchema.extend({ createdAt: v.date(), updatedAt: v.date() })
type Endpoint = v.infer<typeof webhookSchema>

function normalizedSettings({ name, url, events, formIds }: v.infer<typeof createWebhookSchema>) {
  return { name, url: new URL(url).href, events: [...new Set(events)].sort(), formIds: formIds && [...new Set(formIds)].sort() }
}

function readEndpoint(value: unknown): Endpoint {
  const { createdAt, updatedAt, ...fields } = rowSchema.parse(value)
  return { ...fields, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() }
}

function endpointSecret(tenantId: string, id: string) {
  return { tenantId, owner: 'webhooks', name: id }
}

async function loadEndpoint(tx: SqlExecutor, tenantId: string, id: string, lock = false) {
  const [row] = await tx.query(`
    SELECT ${columns}, ${revisionColumn} FROM core.webhooks
    WHERE tenant_id = $1 AND id = $2 ${lock ? 'FOR UPDATE' : ''}
  `, [tenantId, id])
  return versioned('webhook', row, readEndpoint)
}

async function checkFormScope(tx: SqlExecutor, tenantId: string, formIds: readonly string[] | null) {
  if (!formIds) return
  const rows = await tx.query(`
    SELECT id FROM core.forms WHERE tenant_id = $1 AND id = ANY($2::text[]) AND deleted_at IS NULL FOR SHARE
  `, [tenantId, formIds])
  if (rows.length !== formIds.length) throw new WfError('validation.webhook_forms', 'Select forms from the current organization')
}

async function updateEndpoint(tx: OutboxTransaction, tenantId: string, endpoint: Endpoint) {
  const { id, name, url, events, formIds, status } = endpoint
  const [row] = await tx.query(`
    UPDATE core.webhooks SET name = $3, url = $4, events = $5, form_ids = $6, status = $7, revision = revision + 1,
      updated_at = clock_timestamp(),
      dead_streak = CASE WHEN ($7 = 'active' AND status <> 'active') OR url <> $4 THEN 0 ELSE dead_streak END
    WHERE tenant_id = $1 AND id = $2 RETURNING ${columns}, ${revisionColumn}
  `, [tenantId, id, name, url, events, formIds, status])
  await tx.emit(status === 'archived' ? 'webhook.archived' : 'webhook.updated', { status }, { subject: { type: 'webhook', id } })
  return versioned('webhook', row, readEndpoint)
}

export function createTenantWebhookRoutes(kernel: Pick<WrongformKernel, 'requests' | 'events' | 'secrets'>,
  content?: Pick<TenantContentRouter, 'read' | 'write'>, portAllowed = createWebhookPortPolicy()): readonly HttpRoute[] {
  const checkPort = (url: string) => {
    if (!portAllowed(new URL(url))) throw new WfError('validation.webhook_port', 'The installation does not allow this webhook port')
  }
  const { read, mutate } = tenantManagement(kernel, 'webhooks:manage', undefined, content)
  return [{
    path, method: 'get', operationId: 'listTenantWebhooks', summary: 'List organization webhook endpoints',
    authentication: 'required', parameters: [...paging, archived], responses: { 200: { description: 'Endpoint page', schema: webhooksPageSchema } },
    async handler({ request }) {
      const { limit, after } = pagination(request, 'webhooks', webhookIdSchema)
      const archivedOnly = new URL(request.url).searchParams.get('archived') === 'true'
      const rows = await read((tx, { tenantId }) => tx.query(`
        SELECT ${columns} FROM core.webhooks WHERE tenant_id = $1 AND ($2::text IS NULL OR id > $2)
        AND status ${archivedOnly ? '=' : '<>'} 'archived' ORDER BY id LIMIT $3
      `, [tenantId, after, limit + 1]))
      return jsonResponse(page('webhooks', rows.map(readEndpoint), limit), 200, noStore)
    },
  }, jsonBodyRoute({
    path, method: 'post', operationId: 'createTenantWebhook', summary: 'Create a paused webhook endpoint',
    authentication: 'required', parameters: [idempotencyKey], body: createWebhookSchema, maxBodyBytes: 8192,
    responses: { 201: { description: 'Created endpoint and its signing secret', schema: issuedWebhookSchema, headers: etagHeader } },
  }, async ({ request }, input) => {
    const secrets = kernel.secrets
    if (!secrets) throw new WfError('plugin.unavailable', 'Webhook signing secrets are unavailable')
    checkPort(input.url)
    const result = await mutate(async (tx, { tenantId, actor }, _allowed, authority) => {
      const { name, url, events, formIds } = normalizedSettings(input)
      const webhook = await replayCreation(tx, { tenantId, actorId: actor.id, operation: 'webhook.create' },
        request.headers.get('idempotency-key'), [name, url, JSON.stringify(events), JSON.stringify(formIds)], webhookSchema, async () => {
          await checkFormScope(tx, tenantId, formIds)
          const id = newId('whk')
          const [row] = await tx.query(`
            INSERT INTO core.webhooks (id, tenant_id, name, url, events, form_ids)
            VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${columns}
          `, [id, tenantId, name, url, events, formIds])
          if (tx === authority) await secrets.putWithin(authority, endpointSecret(tenantId, id), createOpaqueToken())
          await tx.emit('webhook.created', { status: 'paused' }, { subject: { type: 'webhook', id } })
          return readEndpoint(row)
        })
      const address = endpointSecret(tenantId, webhook.id)
      const secret = await secrets.getWithin(authority, address)
      if (secret) return { webhook, secret }
      if (tx === authority) throw new WfError('secret.not_found', 'The webhook signing secret is unavailable')
      const issued = createOpaqueToken()
      await secrets.putWithin(authority, address, issued)
      return { webhook, secret: issued }
    })
    return jsonResponse(result, 201, { ...noStore, ETag: recordTag(['webhook', result.webhook.id, '1']) })
  }), {
    path: detail, method: 'get', operationId: 'getTenantWebhook', summary: 'Read webhook endpoint settings',
    authentication: 'required', parameters: [key], responses: response,
    async handler({ params }) {
      const current = await read((tx, { tenantId }) => loadEndpoint(tx, tenantId, webhookIdSchema.parse(params.id)))
      return jsonResponse(current.body, 200, { ...noStore, ETag: current.etag })
    },
  }, jsonBodyRoute({
    path: detail, method: 'patch', operationId: 'updateTenantWebhook', summary: 'Update webhook endpoint settings',
    authentication: 'required', parameters: [key, ifMatch], body: patchWebhookSchema, maxBodyBytes: 8192, responses: response,
  }, async ({ request, params }, input) => {
    const id = webhookIdSchema.parse(params.id)
    const result = await mutate(async (tx, { tenantId }) => {
      const current = await loadEndpoint(tx, tenantId, id, true)
      checkRevision(request, current.etag)
      if (current.body.status === 'archived' && input.status !== 'paused') {
        throw new WfError('conflict.webhook_archived', 'Restore the endpoint before changing its settings')
      }
      const proposal = { ...current.body, ...input }
      const next = { ...proposal, ...normalizedSettings(proposal) }
      if (next.url !== current.body.url || next.status === 'active') checkPort(next.url)
      if (input.formIds !== undefined) await checkFormScope(tx, tenantId, next.formIds)
      if (JSON.stringify(next) === JSON.stringify(current.body)) return current
      return updateEndpoint(tx, tenantId, next)
    })
    return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
  }), {
    path: detail, method: 'delete', operationId: 'archiveTenantWebhook', summary: 'Archive a webhook endpoint',
    authentication: 'required', parameters: [key, ifMatch], responses: { 204: { description: 'Endpoint archived' } },
    async handler({ request, params }) {
      await mutate(async (tx, { tenantId }) => {
        const current = await loadEndpoint(tx, tenantId, webhookIdSchema.parse(params.id), true)
        checkRevision(request, current.etag)
        if (current.body.status !== 'archived') await updateEndpoint(tx, tenantId, { ...current.body, status: 'archived' })
      })
      return new Response(null, { status: 204, headers: noStore })
    },
  }]
}
