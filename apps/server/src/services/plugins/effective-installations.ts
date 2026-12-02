import { v } from '@oxog/vld'
import { pluginIdSchema, versionSchema } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'

const installationRow = v.strictObject({
  id: pluginIdSchema, version: versionSchema, candidate: v.string().nullable(), dependsOn: v.array(pluginIdSchema),
})

export async function effectivePluginInstallations(tx: SqlExecutor, tenantId: string) {
  const rows = await tx.query(`
    SELECT c.id, c.version, c.candidate_digest AS candidate, c.depends_on AS "dependsOn"
    FROM core.effective_tenant_plugins($1) e JOIN core.tenant_plugin_catalog c ON c.id = e.plugin_id
  `, [tenantId])
  return new Map(rows.map(raw => {
    const row = installationRow.parse(raw)
    return [row.id, row] as const
  }))
}
