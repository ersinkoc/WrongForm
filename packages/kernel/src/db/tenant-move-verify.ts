import { v } from '@oxog/vld'
import { WfError } from '../errors.js'
import type { SqlExecutor } from './pools.js'
import { assertTenantCreationOperationsKnown, tenantContentCreationPredicate } from './tenant-move-creation-requests.js'
import type { TenantMoveRelation } from './tenant-move-inventory.js'
import { tenantMoveSerializationSettings, tenantMoveTargetConflict } from './tenant-move-rows.js'

const digests = v.array(v.strictObject({ digest: v.string().regex(/^[0-9a-f]{64}$/u) }))

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`
}

function digestCursor(table: string, value: string, subset?: string): string {
  const sourceScope = subset ? `copy_row.tenant_id = $1 AND (${subset})` : 'copy_row.tenant_id = $1'
  return `DECLARE wf_move_verification NO SCROLL CURSOR FOR
    SELECT digest FROM (
      SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(${value}, 'UTF8')), 'hex') AS digest
      FROM ${table} AS copy_row WHERE ${sourceScope}
    ) AS selected_rows ORDER BY digest COLLATE "C"`
}

export async function verifyTenantMoveRows(source: SqlExecutor, target: SqlExecutor, tenantId: string,
  inventory: readonly TenantMoveRelation[]): Promise<Record<string, number>> {
  await Promise.all([source.query(tenantMoveSerializationSettings), target.query(tenantMoveSerializationSettings)])
  const counts: [string, number][] = []
  for (const { schema, name } of inventory.filter(relation => relation.scope === 'tenant')) {
    const table = `${quoteIdentifier(schema)}.${quoteIdentifier(name)}`
    const key = `${schema}.${name}`
    const readAccess = "SELECT pg_catalog.has_table_privilege($1::text, 'SELECT') AS readable"
    const [sourceAccess, targetAccess] = await Promise.all([source.query(readAccess, [table]), target.query(readAccess, [table])])
    if (sourceAccess[0]?.readable !== true || targetAccess[0]?.readable !== true) {
      throw new WfError('db.tenant_move_relation_unreadable', 'The platform role needs read access to verify this table', { table: key })
    }
    const subset = key === 'core.tenant_creation_requests' ? tenantContentCreationPredicate : undefined
    if (subset) await assertTenantCreationOperationsKnown(source, tenantId)
    const foreignTenant = key === 'core.templates' ? 'tenant_id <> $1' : 'tenant_id IS DISTINCT FROM $1'
    const foreignRow = subset ? `${foreignTenant} OR NOT (${subset})` : foreignTenant
    const [scope] = await target.query(`SELECT EXISTS (SELECT FROM ${table} WHERE ${foreignRow}) AS foreign`, [tenantId])
    if (scope?.foreign !== false) throw tenantMoveTargetConflict(key)

    const sourceValue = key === 'core.tenant_user_references'
      ? 'ROW(copy_row.tenant_id, copy_row.user_id, NULL::text)::core.tenant_user_references::text'
      : 'copy_row::text'
    await Promise.all([source.query(digestCursor(table, sourceValue, subset), [tenantId]), target.query(digestCursor(table, 'copy_row::text'), [tenantId])])
    let count = 0
    for (;;) {
      const readPage = 'FETCH FORWARD 100 FROM wf_move_verification'
      const [sourcePage, targetPage] = await Promise.all([source.query(readPage), target.query(readPage)])
      const left = digests.parse(sourcePage)
      const right = digests.parse(targetPage)
      if (left.length !== right.length || left.some(({ digest }, index) => digest !== right[index]?.digest)) {
        throw tenantMoveTargetConflict(key)
      }
      if (left.length === 0) break
      count += left.length
    }
    const close = 'CLOSE wf_move_verification'
    await Promise.all([source.query(close), target.query(close)])
    counts.push([key, count])
  }
  return Object.fromEntries(counts)
}
