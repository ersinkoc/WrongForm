import type { SqlExecutor } from './pools.js'
import { prepareTenantMoveReference } from './tenant-move-references.js'
import { copyTenantTable, tenantMoveSerializationSettings } from './tenant-move-rows.js'

export async function copyRetentionHistory(source: SqlExecutor, target: SqlExecutor, tenantId: string): Promise<Record<string, number>> {
  await source.query(tenantMoveSerializationSettings)
  await target.query(tenantMoveSerializationSettings)
  await prepareTenantMoveReference(target, tenantId)
  await target.query("SET LOCAL app.tenant_move_retention = 'on'")
  const holds = await copyTenantTable(source, target, tenantId, { name: 'legal_holds', keys: ['id'] })
  await target.query('SET LOCAL app.tenant_move_retention = DEFAULT')
  const runs = await copyTenantTable(source, target, tenantId, { name: 'submission_retention_runs', keys: ['submission_id', 'action'] })
  return { legal_holds: holds, submission_retention_runs: runs }
}
