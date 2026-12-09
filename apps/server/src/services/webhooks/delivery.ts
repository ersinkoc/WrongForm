import { v } from '@oxog/vld'
import { eventEnvelopeSchema, eventRetryDelaysSeconds, Outbox, startOutboxWorker, WfError } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor, SubscribeOutbox, TransactionalJobQueue, WorkerJobQueue, WrongformKernel } from '@wrongform/kernel'
import { webhookEventSchema, webhookIdSchema } from '../../api/schemas/webhooks.js'
import { recordWebhookEndpointResult } from './disable.js'
import { webhookTargetHash } from './target.js'

const queueName = 'core.webhooks.deliver'
const jsonObject = v.record(v.json<unknown>())
const jobSchema = v.strictObject({
  tenantId: v.string().regex(/^tnt_[0-9A-HJKMNP-TV-Z]{26}$/u),
  deliveryId: v.string().regex(/^dlv_[0-9A-HJKMNP-TV-Z]{26}$/u),
  attempt: v.number().int().min(1).max(eventRetryDelaysSeconds.length + 1),
})
const planSchema = v.strictObject({
  webhookId: webhookIdSchema, eventId: v.string(), eventType: webhookEventSchema, targetHash: v.string(),
  payload: v.string(), preparedPayload: v.string().nullable(), url: v.string(),
  available: v.boolean(),
})
const resultSchema = v.strictObject({ status: v.number().int().min(100).max(599), elapsedMs: v.number().int().min(0).max(2_147_483_647) })

type DeliveryKernel = Pick<WrongformKernel, 'events' | 'hooks' | 'requests' | 'secrets' | 'services' | 'enabledTenantPlugins'>
type Sender = NonNullable<DeliveryKernel['services']['webhookSender']>
type Plan = v.infer<typeof planSchema>
type Job = v.infer<typeof jobSchema>
type Queue = TransactionalJobQueue & WorkerJobQueue
interface AssignedStorage {
  readonly primary: Pick<DatabasePools, 'withTenant'>
  readonly tenantId: string
  readonly reference: string
}

type AttemptResult = {
  readonly outcome: 'succeeded' | 'http_error' | 'network_error' | 'secret_unavailable'
  readonly statusCode: number | null
  readonly elapsedMs: number
}

async function preparePayload(kernel: Pick<DeliveryKernel, 'hooks' | 'enabledTenantPlugins'>, authority: SqlExecutor,
  plan: Plan, tenantId: string): Promise<string> {
  const event = eventEnvelopeSchema.parse(JSON.parse(plan.payload))
  if (event.tenantId !== tenantId || event.id !== plan.eventId || event.type !== plan.eventType || event.actor.id !== null) {
    throw new WfError('webhook.delivery_mismatch', 'The planned webhook event does not match the delivery')
  }
  if (!kernel.hooks.has('webhook.beforeDeliver')) return plan.payload
  const enabled = await kernel.enabledTenantPlugins(tenantId, authority)
  const { payload } = await kernel.hooks.run('webhook.beforeDeliver', {
    webhook: { id: plan.webhookId }, event: { ...event }, payload: { ...event },
  }, { tenantId, requestId: event.correlationId }, enabled).catch(() => ({ payload: event }))
  const proposed = jsonObject.safeParse(payload.data).data
  if (!proposed) return plan.payload
  const data = Object.entries(jsonObject.parse(event.data))
  const remaining = data.filter(([key, value]) => Object.hasOwn(proposed, key) && Object.is(proposed[key], value))
  return remaining.length === data.length ? plan.payload : JSON.stringify({ ...event, data: Object.fromEntries(remaining) })
}

async function sendWebhook(sender: Sender, plan: Plan, { deliveryId }: Job, body: string, secret: string | null, now: Date, signal: AbortSignal): Promise<AttemptResult> {
  if (!secret) return { outcome: 'secret_unavailable', statusCode: null, elapsedMs: 0 }
  const started = performance.now()
  try {
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(10_000)])
    const response = await sender({ endpoint: plan.url, secret, body, webhookId: plan.webhookId, deliveryId,
      eventType: plan.eventType, timestamp: String(Math.floor(now.getTime() / 1_000)) }, requestSignal)
    requestSignal.throwIfAborted()
    const { status, elapsedMs } = resultSchema.parse(response)
    return { outcome: status >= 200 && status < 300 ? 'succeeded' : 'http_error', statusCode: status, elapsedMs }
  } catch {
    signal.throwIfAborted()
    return { outcome: 'network_error', statusCode: null, elapsedMs: Math.round(performance.now() - started) }
  }
}

export class WebhookDeliveries {
  private readonly outbox: Outbox | undefined

  constructor(
    private readonly database: DatabasePools,
    private readonly kernel: DeliveryKernel,
    private readonly queue: TransactionalJobQueue,
    private readonly now: () => Date = () => new Date(),
    private readonly assigned?: AssignedStorage,
  ) {
    this.outbox = assigned && kernel.events.outbox ? new Outbox(database, kernel.events.catalog) : kernel.events.outbox
  }

  private withAssignment<Result>(tenantId: string | undefined, unassigned: Result,
    run: (authority?: SqlExecutor) => Promise<Result>): Promise<Result> {
    const assigned = this.assigned
    if (!assigned) return run()
    if (tenantId !== assigned.tenantId) return Promise.resolve(unassigned)
    return assigned.primary.withTenant(assigned.tenantId, async authority => {
      const [owner] = await authority.query(`SELECT id FROM core.tenants
        WHERE id = $1 AND db_target = $2 AND status = 'active' FOR SHARE`,
      [assigned.tenantId, 'dedicated:' + assigned.reference])
      return owner ? run(authority) : unassigned
    })
  }

  async enqueueDue(): Promise<number> {
    if (!this.kernel.services.webhookSender) return 0
    const now = this.now().toISOString()
    return this.withAssignment(this.assigned?.tenantId, 0, () => this.database.withPlatform('jobs', async tx => {
      const rows = await tx.query(`
        SELECT d.tenant_id AS "tenantId", d.id AS "deliveryId", d.attempt_count + 1 AS attempt
        FROM core.webhook_deliveries d JOIN core.tenants t ON t.id = d.tenant_id AND t.db_target = 'shared'
        WHERE d.status IN ('pending', 'failed') AND d.next_attempt_at <= $1::timestamptz
          AND (d.enqueued_at IS NULL OR d.enqueued_at <= $1::timestamptz - interval '2 minutes')
          AND ($2::text IS NULL OR d.tenant_id = $2 AND t.status = 'active')
        ORDER BY d.next_attempt_at, d.id LIMIT 500 FOR UPDATE OF d SKIP LOCKED FOR SHARE OF t SKIP LOCKED
      `, [now, this.assigned?.tenantId ?? null])
      const jobs = rows.map(row => jobSchema.parse(row))
      if (!jobs.length) return 0
      await this.queue.enqueueBatch(queueName, jobs, tx)
      const updated = await tx.query(`
        UPDATE core.webhook_deliveries d SET enqueued_at = $1::timestamptz
        FROM jsonb_to_recordset($2::text::jsonb) AS j("tenantId" text, "deliveryId" text)
        WHERE d.tenant_id = j."tenantId" AND d.id = j."deliveryId" RETURNING d.id
      `, [now, JSON.stringify(jobs)])
      if (updated.length !== jobs.length) throw new WfError('webhook.queue_incomplete', 'A selected webhook delivery could not be dispatched')
      return jobs.length
    }))
  }

  async handle(input: unknown, signal: AbortSignal = new AbortController().signal) {
    signal.throwIfAborted()
    const job = jobSchema.parse(input)
    const { tenantId, deliveryId, attempt } = job
    const sender = this.kernel.services.webhookSender
    const { outbox } = this
    const { secrets } = this.kernel
    if (!sender || !outbox || !secrets) return 'unavailable'
    const actor = { kind: 'plugin', id: 'webhooks' } as const
    return this.withAssignment(tenantId, 'stale', authority => outbox.transaction({
      tenantId, actor, requestId: deliveryId, now: this.now(),
    }, async tx => {
      const [tenant] = await tx.query("SELECT id FROM core.tenants WHERE id = $1 AND db_target = 'shared' FOR SHARE", [tenantId])
      if (!tenant) return 'stale'
      const [row] = await tx.query(`
        SELECT d.webhook_id AS "webhookId", d.event_id AS "eventId", d.event_type AS "eventType", d.target_hash AS "targetHash",
          d.payload, d.prepared_payload AS "preparedPayload", w.url,
          (w.status = 'active' AND d.event_type = ANY(w.events) AND (w.form_ids IS NULL OR COALESCE(d.form_id = ANY(w.form_ids), false))
            AND EXISTS (SELECT 1 FROM core.tenants WHERE id = $1 AND status = 'active')
            AND (d.form_id IS NULL OR EXISTS (SELECT 1 FROM core.forms WHERE tenant_id = $1 AND id = d.form_id AND deleted_at IS NULL))) AS available
        FROM core.webhook_deliveries d
        JOIN core.webhooks w ON w.tenant_id = d.tenant_id AND w.id = d.webhook_id
        WHERE d.tenant_id = $1 AND d.id = $2 AND d.attempt_count + 1 = $3 AND d.status IN ('pending','failed')
          AND d.next_attempt_at <= $4::timestamptz AND d.enqueued_at IS NOT NULL
        FOR UPDATE OF d FOR NO KEY UPDATE OF w
      `, [tenantId, deliveryId, attempt, this.now().toISOString()])
      signal.throwIfAborted()
      if (!row) return 'stale'
      const plan = planSchema.parse(row)
      if (!plan.available || webhookTargetHash(plan.url) !== plan.targetHash) {
        await tx.query(`
          UPDATE core.webhook_deliveries SET status = 'cancelled', next_attempt_at = NULL, enqueued_at = NULL
          WHERE tenant_id = $1 AND id = $2
        `, [tenantId, deliveryId])
        return 'cancelled'
      }

      const body = plan.preparedPayload ?? await preparePayload(this.kernel, authority ?? tx, plan, tenantId)
      const secret = await secrets.getWithin(authority ?? tx, { tenantId, owner: 'webhooks', name: plan.webhookId })
      signal.throwIfAborted()
      const now = this.now()
      const result = await this.kernel.requests.run({
        tenantId, actor, requestId: deliveryId, now, locale: 'en', permissions: { tenant: new Set(), workspaces: new Map() },
      }, () => sendWebhook(sender, plan, job, body, secret, now, signal))
      signal.throwIfAborted()
      const delay = result.outcome === 'succeeded' ? undefined : eventRetryDelaysSeconds[attempt - 1]
      const status = result.outcome === 'succeeded' ? 'succeeded' : delay === undefined ? 'dead' : 'failed'
      const next = delay === undefined ? null : new Date(this.now().getTime() + delay * 1_000).toISOString()
      await tx.query(`
        INSERT INTO core.webhook_delivery_attempts (tenant_id, delivery_id, attempt, outcome, status_code, elapsed_ms, started_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7::timestamptz)
      `, [tenantId, deliveryId, attempt, result.outcome, result.statusCode, result.elapsedMs, now.toISOString()])
      await tx.query(`
        UPDATE core.webhook_deliveries SET status = $3, attempt_count = $4, prepared_payload = $5,
          next_attempt_at = $6::timestamptz, enqueued_at = NULL WHERE tenant_id = $1 AND id = $2
      `, [tenantId, deliveryId, status, attempt, body, next])
      if (result.outcome !== 'succeeded') {
        await tx.emit('webhook.delivery_failed', { deliveryId, attempt, status: result.statusCode }, { subject: { type: 'webhook', id: plan.webhookId } })
      }
      if (status !== 'failed') await recordWebhookEndpointResult(tx, tenantId, plan.webhookId, status)
      signal.throwIfAborted()
      return status
    }))
  }
}

export async function startWebhookDeliveryWorker(deliveries: WebhookDeliveries, queue: Queue, subscribe: SubscribeOutbox,
  report: (stage: 'listen' | 'dispatch' | 'deliver') => void) {
  await queue.ensureQueue(queueName)
  const stopQueue = await queue.work(queueName, async ({ data, signal }) => {
    try { await deliveries.handle(data, signal) } catch {
      report('deliver')
      throw new Error('Webhook delivery transaction failed')
    }
  })
  const stopPolling = await startOutboxWorker({ runOnce: () => deliveries.enqueueDue() }, subscribe, report)
  return async () => {
    try { await stopPolling() } finally { await stopQueue() }
  }
}
