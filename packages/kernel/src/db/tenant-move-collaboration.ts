import type { SqlExecutor } from './pools.js'
import { copyTenantTable, tenantMoveSerializationSettings, tenantMoveTreeSelection } from './tenant-move-rows.js'

export async function copyCollaborationState(source: SqlExecutor, target: SqlExecutor, tenantId: string): Promise<Record<string, number>> {
  await source.query(tenantMoveSerializationSettings)
  await target.query(tenantMoveSerializationSettings)
  const comments = await copyTenantTable(source, target, tenantId, {
    name: 'comments', keys: ['id'], selection: tenantMoveTreeSelection('comments'),
  })
  const views = await copyTenantTable(source, target, tenantId, { name: 'saved_views', keys: ['id'] })
  const templates = await copyTenantTable(source, target, tenantId, { name: 'templates', keys: ['id'], allowPlatformRows: true })
  return { comments, saved_views: views, templates }
}
