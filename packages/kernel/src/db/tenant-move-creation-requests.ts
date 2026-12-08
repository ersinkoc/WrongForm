import { WfError } from '../errors.js'
import type { SqlExecutor } from './pools.js'
import { tenantContentCreationOperations, tenantPrimaryCreationOperations } from './tenant-creation-operations.js'
import { copyTenantTable, tenantMoveSerializationSettings } from './tenant-move-rows.js'

const knownOperations = [...tenantContentCreationOperations, ...tenantPrimaryCreationOperations]
export const tenantContentCreationPredicate = `operation IN (${tenantContentCreationOperations.map(operation => `'${operation}'`).join(', ')})`

export async function assertTenantCreationOperationsKnown(source: SqlExecutor, tenantId: string): Promise<void> {
  const [check] = await source.query(`SELECT EXISTS (SELECT FROM core.tenant_creation_requests
    WHERE tenant_id = $1 AND NOT (operation = ANY($2::text[]))) AS unknown`, [tenantId, knownOperations])
  if (check?.unknown !== false) {
    throw new WfError('db.tenant_move_source_data_conflict', 'A tenant creation request uses an unclassified operation', { table: 'core.tenant_creation_requests' })
  }
}

export async function copyCreationRequests(source: SqlExecutor, target: SqlExecutor, tenantId: string): Promise<Record<string, number>> {
  await Promise.all([source.query(tenantMoveSerializationSettings), target.query(tenantMoveSerializationSettings)])
  await assertTenantCreationOperationsKnown(source, tenantId)
  const count = await copyTenantTable(source, target, tenantId, { name: 'tenant_creation_requests',
    keys: ['actor_id', 'operation', 'key_hash'], subset: tenantContentCreationPredicate })
  return { tenant_creation_requests: count }
}
