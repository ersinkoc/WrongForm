import { v } from '@oxog/vld'
import type { SqlExecutor } from '@wrongform/kernel'
import type { FormSchema } from '@wrongform/builder-core'
import { tenantExpressionSignature } from '@wrongform/script-sandbox'
import { scriptId } from '../../api/schemas/tenant-scripts.js'

export { tenantValidatorParamsSchema } from '@wrongform/script-sandbox'

const row = v.strictObject({
  id: scriptId, name: v.string().regex(/^[a-z][a-z0-9_]{0,62}$/u),
  version: v.number().int().min(1).max(2_147_483_647),
  sourceHash: v.string().regex(/^[0-9a-f]{64}$/u),
})

async function activeVersions(tx: SqlExecutor, tenantId: string, kind: 'function' | 'validator') {
  const versions = await tx.query(`
    SELECT s.id, s.name, v.version, v.source_hash AS "sourceHash"
    FROM core.tenant_scripts s
    JOIN core.tenant_script_versions v ON v.tenant_id = s.tenant_id AND v.script_id = s.id AND v.version = s.active_version
    WHERE s.tenant_id = $1 AND s.kind = $2 AND s.status = 'active'
  `, [tenantId, kind])
  return v.array(row).parse(versions)
}

export async function activeDraftFunctions(tx: SqlExecutor, tenantId: string) {
  const versions = await activeVersions(tx, tenantId, 'function')
  return new Map(versions.map(({ name, ...revision }) => {
    return ['tenant.' + name, { signature: tenantExpressionSignature, revision }] as const
  }))
}

export function referencedDraftValidators(schema: FormSchema): ReadonlySet<string> {
  const validators = new Set<string>()
  for (const node of Object.values(schema.nodes)) {
    if (node.kind !== 'field') continue
    for (const rule of node.validations ?? []) if (rule.id.startsWith('tenant/')) validators.add(rule.id)
  }
  return validators
}

export async function activeDraftValidators(tx: SqlExecutor, tenantId: string) {
  const versions = await activeVersions(tx, tenantId, 'validator')
  return new Map(versions.map(({ name, ...revision }) => ['tenant/' + name, revision] as const))
}
