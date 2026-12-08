import type { SqlExecutor } from './pools.js'
import { prepareTenantMoveReference } from './tenant-move-references.js'
import { copyTenantTable, tenantMoveSerializationSettings, tenantMoveTreeSelection, verifyTenantMoveIndex } from './tenant-move-rows.js'

export async function copyWebhookState(source: SqlExecutor, target: SqlExecutor, tenantId: string): Promise<Record<string, number>> {
  await source.query(tenantMoveSerializationSettings)
  await target.query(tenantMoveSerializationSettings)
  await prepareTenantMoveReference(target, tenantId)
  const webhooks = await copyTenantTable(source, target, tenantId, { name: 'webhooks', keys: ['id'] })
  await target.query('LOCK TABLE core.webhook_delivery_keys IN SHARE ROW EXCLUSIVE MODE')
  const deliveries = await copyTenantTable(source, target, tenantId, {
    name: 'webhook_deliveries', keys: ['id'], selection: tenantMoveTreeSelection('webhook_deliveries'),
  })
  const attempts = await copyTenantTable(source, target, tenantId, { name: 'webhook_delivery_attempts', keys: ['delivery_id', 'attempt'] })
  await verifyTenantMoveIndex(target, tenantId, 'webhook_deliveries', 'webhook_delivery_keys', 'id, webhook_id, event_id, created_at, replay_of')
  return { webhooks, webhook_deliveries: deliveries, webhook_delivery_attempts: attempts }
}
