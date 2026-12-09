import { v } from '@oxog/vld'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { WfError } from '../errors.js'
import { newId } from '../ids.js'
import type { JobPayload, TransactionalJobQueue } from '../jobs/queue.js'
import { eventEnvelopeSchema } from './catalog.js'
import { isPrimaryEventType, restrictEventStorage, withEventAssignment } from './placement.js'
import type { EventStoragePlacement } from './placement.js'
import { EventAttemptFailed, EventSubscriptionChanged } from './processor.js'
import type { EventConsumption, EventProcessor } from './processor.js'

export const eventRetryDelaysSeconds = Object.freeze([5, 30, 120, 600, 3_600, 21_600, 21_600, 21_600, 21_600])
const attemptSchema = v.number().int().min(1).max(eventRetryDelaysSeconds.length + 1)
const generationSchema = v.number().int().min(0).max(2_147_483_647)
const deliveryJob = v.union([
  v.strictObject({ event: eventEnvelopeSchema, generation: generationSchema, attempt: attemptSchema }),
  v.strictObject({ event: eventEnvelopeSchema }).transform(job => ({ ...job, generation: 0, attempt: 1 })),
])
const deliveryState = v.strictObject({
  id: v.string(),
  generation: generationSchema,
  attempt: attemptSchema,
  status: v.enum(['queued', 'retry_wait', 'dead', 'finished']),
  event: v.unknown(),
})
const dueDelivery = v.strictObject({
  id: v.string(), event_id: v.string(), tenant_id: v.string().nullable(), consumer: v.string(),
  event: eventEnvelopeSchema, generation: generationSchema, attempt: attemptSchema,
})
const deadDelivery = v.strictObject({
  id: v.string(), consumer: v.string(), eventId: v.string(), tenantId: v.string().nullable(), attempt: attemptSchema,
})

export type DeadEventDelivery = v.infer<typeof deadDelivery>
export type EventDeliveryResult = EventConsumption | 'retry_wait' | 'dead' | 'stale'

export class EventDeliveries {
  constructor(
    private readonly db: DatabasePools,
    private readonly processor: EventProcessor,
    private readonly queue: TransactionalJobQueue,
    private readonly now: () => Date = () => new Date(),
    private readonly placement?: EventStoragePlacement,
  ) {}

  async handle(consumer: string, input: unknown, signal: AbortSignal = new AbortController().signal): Promise<EventDeliveryResult> {
    signal.throwIfAborted()
    const { event, attempt, generation } = deliveryJob.parse(input)
    if (this.placement?.kind === 'dedicated' &&
        (event.tenantId !== this.placement.tenantId || isPrimaryEventType(event.type))) return 'stale'
    const run = async (tx: SqlExecutor): Promise<EventDeliveryResult> => {
      const tenant = event.tenantId
      if (this.placement?.kind === 'primary' && tenant !== null && !isPrimaryEventType(event.type)) {
        const [placement] = await tx.query('SELECT db_target FROM core.tenants WHERE id = $1 FOR SHARE', [tenant])
        if (placement?.db_target !== 'shared') return 'stale'
      }
      const submissionEvent = tenant !== null && event.subject.type === 'submission'
      if (submissionEvent) {
        // Serialize delivery with erasure of the corresponding response.
        await tx.query('SELECT id FROM core.submissions WHERE tenant_id = $1 AND id = $2 FOR SHARE', [tenant, event.subject.id])
      }
      if (generation === 0 && attempt === 1) {
        let initialEvent = event
        if (submissionEvent) {
          const [current] = await tx.query('SELECT payload FROM core.outbox WHERE tenant_id = $1 AND id = $2', [tenant, event.id])
          if (current) initialEvent = eventEnvelopeSchema.parse(current.payload)
        }
        await tx.query(`
          INSERT INTO core.event_deliveries (id, tenant_id, consumer, event_id, generation, attempt, status, event)
          VALUES ($1, $2, $3, $4, 0, 1, 'queued', $5::jsonb)
          ON CONFLICT (consumer, event_id) DO NOTHING
        `, [newId('job'), tenant, consumer, event.id, { ...initialEvent }])
      }
      const [raw] = await tx.query(`
        SELECT id, generation, attempt, status, event FROM core.event_deliveries
        WHERE tenant_id IS NOT DISTINCT FROM $1 AND consumer = $2 AND event_id = $3 FOR UPDATE
      `, [tenant, consumer, event.id])
      if (!raw) return 'stale'
      const delivery = deliveryState.parse(raw)
      if (delivery.status !== 'queued' || delivery.attempt !== attempt || delivery.generation !== generation) return 'stale'
      const stored = eventEnvelopeSchema.parse(delivery.event)
      if (stored.id !== event.id || stored.tenantId !== tenant || stored.type !== event.type) {
        throw new WfError('event.delivery_mismatch', 'Stored event does not match the delivery identity')
      }
      if (!tx.savepoint) throw new WfError('db.savepoint_unavailable', 'The database adapter does not support savepoints')
      let status: 'finished' | 'retry_wait' | 'dead' = 'finished'
      let result: EventDeliveryResult
      let nextAttempt: string | null = null
      try {
        result = await tx.savepoint(sql => this.processor.consumeWithin(consumer, stored, sql, signal))
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof EventSubscriptionChanged) {
          result = 'inactive'
        } else if (error instanceof EventAttemptFailed) {
          const seconds = eventRetryDelaysSeconds[attempt - 1]
          status = seconds === undefined ? 'dead' : 'retry_wait'
          nextAttempt = seconds === undefined ? null : new Date(this.now().getTime() + seconds * 1_000).toISOString()
          result = status
        } else {
          throw error
        }
      }
      signal.throwIfAborted()
      const updated = await tx.query(`
        UPDATE core.event_deliveries SET status = $3, attempt = $4, next_attempt_at = $5::timestamptz,
          event = CASE WHEN $3 = 'finished' THEN NULL ELSE event END
        WHERE tenant_id IS NOT DISTINCT FROM $1 AND id = $2
        RETURNING id
      `, [tenant, delivery.id, status, nextAttempt === null ? attempt : attempt + 1, nextAttempt])
      if (updated.length !== 1) throw new WfError('event.delivery_incomplete', 'The locked event delivery could not be updated')
      signal.throwIfAborted()
      return result
    }
    return withEventAssignment<EventDeliveryResult>(this.placement, 'stale', () =>
      event.tenantId === null ? this.db.withPlatform('outbox', run) : this.db.withTenant(event.tenantId, run))
  }

  enqueueDue(): Promise<number> {
    return withEventAssignment(this.placement, 0, () => this.db.withPlatform('outbox', async tx => {
      const { filter, values } = restrictEventStorage(this.placement, 'delivery', [this.now().toISOString()])
      const rows = await tx.query(`
        SELECT id, event_id, tenant_id, consumer, event, generation, attempt
        FROM core.event_deliveries AS candidate
        WHERE status = 'retry_wait' AND next_attempt_at <= $1::timestamptz ${filter}
        ORDER BY next_attempt_at, id LIMIT 500 FOR UPDATE OF candidate SKIP LOCKED
      `, values)
      const jobs = new Map<string, JobPayload[]>()
      const ids = new Map<string | null, string[]>()
      for (const row of rows) {
        const delivery = dueDelivery.parse(row)
        if (delivery.event.id !== delivery.event_id || delivery.event.tenantId !== delivery.tenant_id) {
          throw new WfError('event.delivery_mismatch', 'Stored event does not match the delivery identity')
        }
        const { event, generation, attempt } = delivery
        const name = `evt.${delivery.consumer}`
        const batch = jobs.get(name) ?? []
        batch.push({ event, generation, attempt })
        jobs.set(name, batch)
        const scope = ids.get(delivery.tenant_id) ?? []
        scope.push(delivery.id)
        ids.set(delivery.tenant_id, scope)
      }
      for (const [name, batch] of jobs) await this.queue.enqueueBatch(name, batch, tx)
      for (const [tenant, scope] of ids) {
        const updated = await tx.query(`
          UPDATE core.event_deliveries SET status = 'queued', next_attempt_at = NULL
          WHERE tenant_id IS NOT DISTINCT FROM $1 AND id = ANY($2::text[]) AND status = 'retry_wait'
          RETURNING id
        `, [tenant, scope])
        if (updated.length !== scope.length) throw new WfError('event.delivery_incomplete', 'A selected event retry could not be dispatched')
      }
      return rows.length
    }))
  }

  listDead(beforeId: string | null = null, limit = 100): Promise<readonly DeadEventDelivery[]> {
    const { filter, values } = restrictEventStorage(this.placement, 'delivery', [beforeId, limit])
    return withEventAssignment<readonly DeadEventDelivery[]>(this.placement, [], () => this.db.withPlatform('jobs',
      async tx => v.array(deadDelivery).parse(await tx.query(`
      SELECT id, consumer, event_id AS "eventId", tenant_id AS "tenantId", attempt
      FROM core.event_deliveries AS candidate WHERE status = 'dead' AND ($1::text IS NULL OR id < $1) ${filter}
      ORDER BY id DESC LIMIT $2
    `, values))))
  }

  retryDead(id: string, recordRetry?: (tx: SqlExecutor) => Promise<void>): Promise<boolean> {
    return withEventAssignment(this.placement, false, () => this.db.withPlatform('jobs', async tx => {
      const { filter, values } = restrictEventStorage(this.placement, 'delivery', [id, this.now().toISOString()])
      const rows = await tx.query(`
        UPDATE core.event_deliveries AS candidate
        SET status = 'retry_wait', generation = generation + 1, attempt = 1, next_attempt_at = $2::timestamptz
        WHERE id = $1 AND status = 'dead' ${filter} RETURNING id
      `, values)
      if (rows.length === 0) return false
      await recordRetry?.(tx)
      return true
    }))
  }
}
