import type { SqlExecutor } from './pools.js'
import { prepareTenantMoveReference } from './tenant-move-references.js'
import { copyTenantTable, tenantMoveSerializationSettings, tenantMoveTargetConflict } from './tenant-move-rows.js'

export async function copyFileState(source: SqlExecutor, target: SqlExecutor, tenantId: string): Promise<Record<string, number>> {
  await source.query(tenantMoveSerializationSettings)
  await target.query(tenantMoveSerializationSettings)
  await prepareTenantMoveReference(target, tenantId)
  const keys = await copyTenantTable(source, target, tenantId, { name: 'file_key_references', keys: ['version'] })
  await target.query("SET LOCAL app.tenant_move_files = 'on'")
  const files = await copyTenantTable(source, target, tenantId, { name: 'files', keys: ['id'] })
  await target.query('SET LOCAL app.tenant_move_files = DEFAULT')
  const [usage] = await source.query(`SELECT COALESCE((SELECT retained_bytes FROM core.file_storage_usage WHERE tenant_id = $1), 0)::text AS bytes`, [tenantId])
  const [storage] = await target.query(`SELECT (
    NOT EXISTS (SELECT FROM core.file_storage_usage WHERE tenant_id IS DISTINCT FROM $1)
    AND COALESCE((SELECT retained_bytes FROM core.file_storage_usage WHERE tenant_id = $1), 0) = $2::bigint
  ) AS matches`, [tenantId, typeof usage?.bytes === 'string' ? usage.bytes : null])
  if (storage?.matches !== true) throw tenantMoveTargetConflict('core.file_storage_usage')
  const uploads = await copyTenantTable(source, target, tenantId, { name: 'uploads', keys: ['id'] })
  const media = await copyTenantTable(source, target, tenantId, { name: 'form_version_media', keys: ['form_id', 'version_id', 'file_id'] })
  return { file_key_references: keys, files, uploads, form_version_media: media }
}
