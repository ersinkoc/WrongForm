import type { SqlExecutor } from './pools.js'
import { prepareTenantMoveReference } from './tenant-move-references.js'
import { copyTenantTable, tenantMoveSerializationSettings, verifyTenantMoveIndex } from './tenant-move-rows.js'

const deliveryOrder = `
  WITH RECURSIVE replay_tree AS (
    SELECT id, 0 AS depth FROM core.webhook_deliveries WHERE tenant_id = $1 AND replay_of IS NULL
    UNION ALL
    SELECT child.id, parent.depth + 1 FROM core.webhook_deliveries AS child
    JOIN replay_tree AS parent ON child.replay_of = parent.id WHERE child.tenant_id = $1
  )
  SELECT delivery::text AS payload FROM core.webhook_deliveries AS delivery
  JOIN replay_tree ON replay_tree.id = delivery.id WHERE delivery.tenant_id = $1
  ORDER BY replay_tree.depth, delivery.id`

export async function copyWebhookState(source: SqlExecutor, target: SqlExecutor, tenantId: string): Promise<Record<string, number>> {
  await source.query(tenantMoveSerializationSettings)
  await target.query(tenantMoveSerializationSettings)
  await prepareTenantMoveReference(target, tenantId)
  const webhooks = await copyTenantTable(source, target, tenantId, { name: 'webhooks', keys: ['id'] })
  await target.query('LOCK TABLE core.webhook_delivery_keys IN SHARE ROW EXCLUSIVE MODE')
  const deliveries = await copyTenantTable(source, target, tenantId, {
    name: 'webhook_deliveries', keys: ['id'], selection: deliveryOrder,
  })
  const attempts = await copyTenantTable(source, target, tenantId, { name: 'webhook_delivery_attempts', keys: ['delivery_id', 'attempt'] })
  await verifyTenantMoveIndex(target, tenantId, 'webhook_deliveries', 'webhook_delivery_keys', 'id, webhook_id, event_id, created_at, replay_of')
  return { webhooks, webhook_deliveries: deliveries, webhook_delivery_attempts: attempts }
}
