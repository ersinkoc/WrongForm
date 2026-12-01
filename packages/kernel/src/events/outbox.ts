import type { EventEnvelope, EventSubject } from '@wrongform/plugin-sdk'
import type { Actor, RequestContext } from '../context/request-context.js'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { newId } from '../ids.js'
import { eventEnvelopeSchema } from './catalog.js'
import type { EventCatalog } from './catalog.js'

export type EventOrigin = Pick<RequestContext, 'tenantId' | 'requestId' | 'now'> & { readonly actor: Actor }

export interface EmitEventOptions {
  readonly subject: EventSubject
  readonly version?: number
}

export interface OutboxTransaction extends SqlExecutor {
  emit(type: string, input: unknown, options: EmitEventOptions): Promise<EventEnvelope>
}

export class Outbox {
  constructor(private readonly db: DatabasePools, private readonly catalog: EventCatalog) {}

  transaction<Value>(
    origin: EventOrigin,
    run: (tx: OutboxTransaction) => Promise<Value>,
    cause?: Pick<EventEnvelope, 'id' | 'correlationId'>,
  ): Promise<Value> {
    const execute = (sql: SqlExecutor) => run(this.bind(sql, origin, cause))
    return origin.tenantId === null ? this.db.withPlatform('outbox', execute) : this.db.withTenant(origin.tenantId, execute)
  }

  bind(
    sql: SqlExecutor,
    origin: EventOrigin,
    cause?: Pick<EventEnvelope, 'id' | 'correlationId'>,
  ): OutboxTransaction {
    return bindOutbox(sql, this.catalog, origin, cause)
  }
}

export function bindOutbox(sql: SqlExecutor, catalog: EventCatalog, origin: EventOrigin,
  cause?: Pick<EventEnvelope, 'id' | 'correlationId'>): OutboxTransaction {
  return Object.freeze({
    query: sql.query.bind(sql),
    emit: async (type, input, options) => {
      const { version, data } = catalog.parse(type, input, options.version)
      const event = eventEnvelopeSchema.parse({
        id: newId('evt'), type, version, tenantId: origin.tenantId, occurredAt: origin.now.toISOString(),
        actor: { type: origin.actor.kind, id: origin.actor.id ?? null },
        subject: options.subject, data, correlationId: cause?.correlationId ?? origin.requestId,
        ...(cause ? { causationId: cause.id } : {}),
      })
      await sql.query(`
        WITH inserted AS (
          INSERT INTO core.outbox (id, tenant_id, type, version, payload, occurred_at)
          VALUES ($1, $2, $3, $4, $5::jsonb, $6::timestamptz)
          RETURNING id
        )
        SELECT pg_catalog.pg_notify('wf_outbox', id) FROM inserted
      `, [event.id, event.tenantId, event.type, event.version, { ...event }, event.occurredAt])
      return event
    },
  } satisfies OutboxTransaction)
}
