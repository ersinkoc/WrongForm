import type { SqlExecutor } from './pools.js'
import { copyTenantTable, tenantMoveSerializationSettings } from './tenant-move-rows.js'

export async function copyScriptContent(source: SqlExecutor, target: SqlExecutor, tenantId: string): Promise<Record<string, number>> {
  await source.query(tenantMoveSerializationSettings)
  await target.query(tenantMoveSerializationSettings)
  await target.query('SET CONSTRAINTS core.tenant_scripts_active_version_fkey DEFERRED')
  const scripts = await copyTenantTable(source, target, tenantId, { name: 'tenant_scripts', keys: ['id'] })
  const versions = await copyTenantTable(source, target, tenantId, { name: 'tenant_script_versions', keys: ['script_id', 'version'] })
  await target.query('SET CONSTRAINTS core.tenant_scripts_active_version_fkey IMMEDIATE')
  return { tenant_scripts: scripts, tenant_script_versions: versions }
}
