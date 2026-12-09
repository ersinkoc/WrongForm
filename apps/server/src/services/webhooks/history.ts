import { v } from '@oxog/vld'
import { newId, WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { webhookEventSchema, webhookIdSchema } from '../../api/schemas/webhooks.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import { webhookTargetHash } from './target.js'

const path = '/api/v1/webhooks/{id}/deliveries'
const detail = `${path}/{deliveryId}` as const
const noStore = { 'Cache-Control': 'no-store' }
const date = v.iso.datetime({ offset: true })
const deliveryIdSchema = v.string().regex(/^dlv_[0-9A-HJKMNP-TV-Z]{26}$/u)
const status = v.enum(['pending', 'succeeded', 'failed', 'dead', 'cancelled'])
const scope = v.strictObject({ formId: v.string().nullable(), eventId: v.string(), eventType: webhookEventSchema })
const delivery = scope.extend({
  id: deliveryIdSchema, status, attemptCount: v.number().int().min(0).max(10), createdAt: date,
  nextAttemptAt: date.nullable(), replayOf: deliveryIdSchema.nullable(),
})
const summaryRow = delivery.extend({ createdAt: v.date(), nextAttemptAt: v.date().nullable() })
const attempt = v.strictObject({
  attempt: v.number().int().min(1).max(10), outcome: v.enum(['succeeded', 'http_error', 'network_error', 'secret_unavailable']),
  statusCode: v.number().int().min(100).max(599).nullable(), elapsedMs: v.number().int().nonnegative(), startedAt: date,
})
const attemptRow = attempt.extend({ startedAt: v.date() })
const replayable = scope.extend({
  status, payload: v.string(), preparedPayload: v.string().nullable(), targetHash: v.string(),
  url: v.string(), available: v.boolean(),
})
const collection = v.strictObject({ items: v.array(delivery), nextCursor: v.string().nullable() })
const deliveryDetail = v.strictObject({ delivery, attempts: v.array(attempt) })
const columns = `id, event_id AS "eventId", event_type AS "eventType", form_id AS "formId", status,
  attempt_count AS "attemptCount", created_at AS "createdAt", next_attempt_at AS "nextAttemptAt", replay_of AS "replayOf"`
const webhookParameter: HttpParameter = { in: 'path', name: 'id', required: true, schema: webhookIdSchema }
const deliveryParameter: HttpParameter = { in: 'path', name: 'deliveryId', required: true, schema: deliveryIdSchema }

function readDelivery(value: unknown) {
  const { createdAt, nextAttemptAt, ...record } = summaryRow.parse(value)
  return { ...record, createdAt: createdAt.toISOString(), nextAttemptAt: nextAttemptAt?.toISOString() ?? null }
}

async function loadDelivery(tx: SqlExecutor, tenantId: string, webhookId: string, id: string) {
  const [row] = await tx.query(`
    SELECT ${columns} FROM core.webhook_deliveries WHERE tenant_id = $1 AND webhook_id = $2 AND id = $3
  `, [tenantId, webhookId, id])
  if (!row) throw new WfError('webhook.delivery_not_found', 'The webhook delivery was not found')
  return readDelivery(row)
}

async function redeliver(tx: OutboxTransaction, tenantId: string, webhookId: string, sourceId: string) {
  const [row] = await tx.query(`
    SELECT d.event_id AS "eventId", d.event_type AS "eventType", d.form_id AS "formId", d.status,
      d.payload, d.prepared_payload AS "preparedPayload", d.target_hash AS "targetHash", w.url,
      (w.status = 'active' AND d.event_type = ANY(w.events) AND (w.form_ids IS NULL OR COALESCE(d.form_id = ANY(w.form_ids), false))
        AND (d.form_id IS NULL OR EXISTS (SELECT 1 FROM core.forms WHERE tenant_id = $1 AND id = d.form_id AND deleted_at IS NULL))) AS available
    FROM core.webhook_deliveries d JOIN core.webhooks w ON w.tenant_id = d.tenant_id AND w.id = d.webhook_id
    WHERE d.tenant_id = $1 AND d.webhook_id = $2 AND d.id = $3 FOR SHARE OF d, w
  `, [tenantId, webhookId, sourceId])
  if (!row) throw new WfError('webhook.delivery_not_found', 'The webhook delivery was not found')
  const source = replayable.parse(row)
  if (source.status === 'pending' || source.status === 'failed') {
    throw new WfError('conflict.webhook_delivery_running', 'Wait for this delivery to finish')
  }
  if (!source.available || webhookTargetHash(source.url) !== source.targetHash) {
    throw new WfError('conflict.webhook_delivery_target', 'The current endpoint does not match the delivery')
  }
  const id = newId('dlv')
  const [inserted] = await tx.query(`
    INSERT INTO core.webhook_deliveries (id, tenant_id, webhook_id, event_id, event_type, form_id, target_hash, payload,
      prepared_payload, replay_of)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING ${columns}
  `, [id, tenantId, webhookId, source.eventId, source.eventType, source.formId, source.targetHash, source.payload, source.preparedPayload, sourceId])
  const result = readDelivery(inserted)
  await tx.emit('webhook.redelivery_requested', { deliveryId: id, replayOf: sourceId }, { subject: { type: 'webhook', id: webhookId } })
  return result
}

export function createWebhookDeliveryRoutes(kernel: Pick<WrongformKernel, 'requests' | 'events'>,
  content?: Pick<TenantContentRouter, 'read' | 'write'>): readonly HttpRoute[] {
  const { read, mutate } = tenantManagement(kernel, 'webhooks:manage', undefined, content)
  return [{
    path, method: 'get', operationId: 'listWebhookDeliveries', summary: 'List deliveries for a webhook endpoint',
    authentication: 'required', parameters: [webhookParameter, ...paging],
    responses: { 200: { description: 'Webhook delivery page', schema: collection } },
    async handler({ request, params }) {
      const webhookId = webhookIdSchema.parse(params.id)
      const { limit, after } = pagination(request, 'webhook-deliveries', deliveryIdSchema)
      const rows = await read(async (tx, { tenantId }) => {
        const [endpoint] = await tx.query('SELECT id FROM core.webhooks WHERE tenant_id = $1 AND id = $2', [tenantId, webhookId])
        if (!endpoint) throw new WfError('webhook.not_found', 'The webhook was not found')
        return tx.query(`
          SELECT ${columns} FROM core.webhook_deliveries WHERE tenant_id = $1 AND webhook_id = $2
            AND ($3::text IS NULL OR id < $3) ORDER BY id DESC LIMIT $4
        `, [tenantId, webhookId, after, limit + 1])
      })
      return jsonResponse(page('webhook-deliveries', rows.map(readDelivery), limit), 200, noStore)
    },
  }, {
    path: detail, method: 'get', operationId: 'getWebhookDelivery', summary: 'Read a delivery and its attempts',
    authentication: 'required', parameters: [webhookParameter, deliveryParameter],
    responses: { 200: { description: 'Webhook delivery history', schema: deliveryDetail } },
    async handler({ params }) {
      const webhookId = webhookIdSchema.parse(params.id)
      const id = deliveryIdSchema.parse(params.deliveryId)
      const result = await read(async (tx, { tenantId }) => {
        const summary = await loadDelivery(tx, tenantId, webhookId, id)
        const rows = await tx.query(`
          SELECT attempt, outcome, status_code AS "statusCode", elapsed_ms AS "elapsedMs", started_at AS "startedAt"
          FROM core.webhook_delivery_attempts WHERE tenant_id = $1 AND delivery_id = $2 ORDER BY attempt
        `, [tenantId, id])
        const attempts = rows.map(row => {
          const { startedAt, ...fields } = attemptRow.parse(row)
          return { ...fields, startedAt: startedAt.toISOString() }
        })
        return { delivery: summary, attempts }
      })
      return jsonResponse(result, 200, noStore)
    },
  }, {
    path: `${detail}/redeliver`, method: 'post', operationId: 'redeliverWebhook', summary: 'Queue an additional webhook delivery',
    authentication: 'required', parameters: [webhookParameter, deliveryParameter, idempotencyKey],
    responses: { 202: { description: 'Queued delivery', schema: delivery } },
    async handler({ request, params }) {
      const webhookId = webhookIdSchema.parse(params.id)
      const source = deliveryIdSchema.parse(params.deliveryId)
      const result = await mutate((tx, { tenantId, actor }) => replayCreation(tx,
        { tenantId, actorId: actor.id, operation: 'webhook.redeliver' }, request.headers.get('idempotency-key'),
        [webhookId, source], delivery, () => redeliver(tx, tenantId, webhookId, source)))
      return jsonResponse(result, 202, noStore)
    },
  }]
}
