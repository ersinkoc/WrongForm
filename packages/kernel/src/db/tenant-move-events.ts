import type { SqlExecutor } from './pools.js'
import { copyTenantTable, tenantMoveSerializationSettings, verifyTenantMoveIndex } from './tenant-move-rows.js'

const tables = [
  ['outbox', ['id']], ['event_deliveries', ['id']], ['event_consumptions', ['consumer', 'event_id']],
] as const

export async function copyEventState(source: SqlExecutor, target: SqlExecutor, tenantId: string): Promise<Record<string, number>> {
  await source.query(tenantMoveSerializationSettings)
  await target.query(tenantMoveSerializationSettings)
  await target.query('LOCK TABLE core.outbox_event_keys IN SHARE ROW EXCLUSIVE MODE')
  const counts: [string, number][] = []
  for (const [name, keys] of tables) counts.push([name, await copyTenantTable(source, target, tenantId, { name, keys })])
  await verifyTenantMoveIndex(target, tenantId, 'outbox', 'outbox_event_keys', 'id, occurred_at')
  return Object.fromEntries(counts)
}
