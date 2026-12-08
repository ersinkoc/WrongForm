import type { SqlExecutor } from './pools.js'
import { prepareTenantMoveReference } from './tenant-move-references.js'
import { copyTenantTable, tenantMoveSerializationSettings } from './tenant-move-rows.js'

export async function copyDigitizationState(source: SqlExecutor, target: SqlExecutor, tenantId: string): Promise<Record<string, number>> {
  await source.query(tenantMoveSerializationSettings)
  await target.query(tenantMoveSerializationSettings)
  await prepareTenantMoveReference(target, tenantId)
  const jobs = await copyTenantTable(source, target, tenantId, { name: 'ai_digitize_jobs', keys: ['id'] })
  const pages = await copyTenantTable(source, target, tenantId, { name: 'ai_digitize_image_pages', keys: ['job_id', 'position'] })
  return { ai_digitize_jobs: jobs, ai_digitize_image_pages: pages }
}
