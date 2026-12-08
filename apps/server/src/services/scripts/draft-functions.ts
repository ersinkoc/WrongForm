import { v } from '@oxog/vld'
import type { SqlExecutor } from '@wrongform/kernel'
import { tenantExpressionSignature } from '@wrongform/script-sandbox'
import { scriptId } from '../../api/schemas/tenant-scripts.js'

const row = v.strictObject({
  id: scriptId, name: v.string().regex(/^[a-z][a-z0-9_]{0,62}$/u),
  version: v.number().int().min(1).max(2_147_483_647),
  sourceHash: v.string().regex(/^[0-9a-f]{64}$/u),
})

export async function activeDraftFunctions(tx: SqlExecutor, tenantId: string) {
  const versions = await tx.query(`
    SELECT s.id, s.name, v.version, v.source_hash AS "sourceHash"
    FROM core.tenant_scripts s
    JOIN core.tenant_script_versions v ON v.tenant_id = s.tenant_id AND v.script_id = s.id AND v.version = s.active_version
    WHERE s.tenant_id = $1 AND s.kind = 'function' AND s.status = 'active'
  `, [tenantId])
  return new Map(versions.map(stored => {
    const { name, ...revision } = row.parse(stored)
    return ['tenant.' + name, { signature: tenantExpressionSignature, revision }] as const
  }))
}
