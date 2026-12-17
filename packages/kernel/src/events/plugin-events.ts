import { AsyncLocalStorage } from 'node:async_hooks'
import { documentRevocationInputSchema } from '@wrongform/schema/inbox'
import type { EventEnvelope, EventHandler, PluginEventContext } from '@wrongform/plugin-sdk'
import type { RequestContextStore } from '../context/request-context.js'
import { appendAudit } from '../db/audit.js'
import type { DatabasePools } from '../db/pools.js'
import { WfError } from '../errors.js'
import { dashboardReportRequestedType, EventCatalog, expiredExportEventData, legalHoldEventData, responseEncryptionRewrittenEventData, retentionCompletedEventData } from './catalog.js'
import { EventConsumers } from './consumers.js'
import type { EventConsumerOwner } from './consumers.js'
import { LocalEventNotifications } from './local.js'
import { Outbox } from './outbox.js'
import type { OutboxTransaction } from './outbox.js'

function coreAuditData(event: EventEnvelope) {
  if (event.type === 'legal_hold.created' || event.type === 'legal_hold.released') {
    return legalHoldEventData.parse(event.data)
  }
  if (event.type === 'document.revoked') {
    const revocation = documentRevocationInputSchema.safeParse(event.data)
    if (revocation.success) return revocation.data
  }
  if (event.type === 'export.output_expired') return expiredExportEventData.parse(event.data)
  if (event.type === 'submission.retention_completed') return retentionCompletedEventData.parse(event.data)
  if (event.type === 'submission.encryption_rewritten') return responseEncryptionRewrittenEventData.parse(event.data)
  return {}
}

interface DeliveryScope {
  readonly tenantId: string | null
  readonly cause: Pick<EventEnvelope, 'id' | 'correlationId'>
  readonly transaction: OutboxTransaction
  readonly signal: AbortSignal
  open: boolean
}

export class PluginEvents {
  readonly catalog = new EventCatalog()
  readonly consumers = new EventConsumers()
  readonly local = new LocalEventNotifications()
  readonly outbox: Outbox | undefined
  readonly #delivery = new AsyncLocalStorage<DeliveryScope>()

  constructor(private readonly requests: RequestContextStore, db?: DatabasePools) {
    this.outbox = db && new Outbox(db, this.catalog)
  }

  captureAudit(owner: EventConsumerOwner): void {
    this.consumers.registerCoreExtension(owner, 'audit-core-events', (event, { transaction, auditTransaction }) => appendAudit(auditTransaction ?? transaction, {
      tenantId: event.tenantId, occurredAt: event.occurredAt, actor: event.actor, action: event.type,
      subject: event.subject, sourceEventId: event.id,
      data: coreAuditData(event),
    }), type => this.catalog.isCoreEvent(type))
  }

  subscribe(owner: EventConsumerOwner, pattern: string, name: string, handler: EventHandler, approved: boolean): void {
    if (!approved && !pattern.startsWith(`${owner.id}.`)) {
      throw new WfError('plugin.permission_denied', 'Event subscription requires an approved pattern')
    }
    if (typeof handler !== 'function') throw new WfError('event.consumer_invalid', 'Event subscriptions require a handler')
    this.consumers.register(owner, pattern, name, async (event, context) => {
      const { tenantId, id, correlationId } = event
      const { transaction, now, signal } = context
      const scope: DeliveryScope = { tenantId, cause: { id, correlationId }, transaction, signal, open: true }
      try {
        await this.#delivery.run(scope, () => this.requests.run({
          tenantId, actor: { kind: 'plugin', id: owner.id }, requestId: correlationId, now,
          locale: 'en', permissions: { tenant: new Set(), workspaces: new Map() },
        }, () => handler(event, { tenantId, now: new Date(now), signal })))
      } finally {
        scope.open = false
      }
    }, type => type !== dashboardReportRequestedType && (approved || this.catalog.isOwnedBy(type, owner.id)))
  }

  async emit(
    owner: EventConsumerOwner,
    name: string,
    input: unknown,
    options: Parameters<PluginEventContext['emit']>[2],
  ): Promise<void> {
    const request = this.requests.require()
    if ((options.tenantId !== undefined && request.tenantId !== options.tenantId) ||
        (request.tenantId === null && owner.trust !== 'core')) {
      throw new WfError('plugin.permission_denied', 'Event publishing requires matching tenant scope')
    }
    const type = `${owner.id}.${name}`
    if (!this.catalog.isOwnedBy(type, owner.id)) throw new WfError('event.not_defined', 'Event is not defined by this plugin')
    if (!this.outbox) throw new WfError('event.outbox_unavailable', 'Event publishing requires a database connection')
    const origin = { ...request, actor: { kind: 'plugin', id: owner.id } as const }
    const scope = this.#delivery.getStore()
    if (scope) {
      if (!scope.open || scope.tenantId !== request.tenantId) {
        throw new WfError('event.transaction_closed', 'The event transaction scope has ended')
      }
      scope.signal.throwIfAborted()
      await this.outbox.bind(scope.transaction, origin, scope.cause).emit(type, input, { subject: options.subject })
      return
    }
    await this.outbox.transaction(origin, tx => tx.emit(type, input, { subject: options.subject }))
  }

  unregisterPlugin(id: string): void {
    this.consumers.unregisterPlugin(id)
    this.catalog.unregisterPlugin(id)
  }
}
