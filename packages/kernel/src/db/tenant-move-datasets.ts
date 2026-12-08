import type { SqlExecutor } from './pools.js'
import { prepareTenantMoveReference } from './tenant-move-references.js'
import { copyTenantTable, tenantMoveSerializationSettings } from './tenant-move-rows.js'

const tables = [
  ['datasets', ['id']],
  ['dataset_versions', ['dataset_id', 'version']],
  ['dataset_rows', ['dataset_id', 'version', 'row_key']],
  ['dataset_search', ['dataset_id', 'version', 'column_key', 'row_key']],
] as const

export async function copyDatasetContent(source: SqlExecutor, target: SqlExecutor, tenantId: string): Promise<Record<string, number>> {
  await source.query(tenantMoveSerializationSettings)
  await target.query(tenantMoveSerializationSettings)
  await prepareTenantMoveReference(target, tenantId)
  const counts: [string, number][] = []
  for (const [name, keys] of tables) counts.push([name, await copyTenantTable(source, target, tenantId, { name, keys })])
  return Object.fromEntries(counts)
}
