import { v } from '@oxog/vld'
import { formValuesSchema, migrateSchema, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { partitionResponseValues } from './sensitive.js'

const submissionId = v.string().regex(/^sub_[0-9A-HJKMNP-TV-Z]{26}$/u)
const row = v.strictObject({
  id: submissionId, schema: v.unknown(), values: formValuesSchema, sealed: v.boolean(),
})

export async function inspectResponseProtectionBatch(tx: SqlExecutor, tenantId: string, limit: number, after?: string) {
  const size = v.number().int().min(1).max(200).parse(limit)
  const cursor = after === undefined ? '' : submissionId.parse(after)
  const rows = v.array(row).parse(await tx.query(`
    SELECT s.id, f.schema, s."values", s.encrypted_values IS NOT NULL AS sealed
    FROM core.submissions s
    JOIN core.form_versions f ON f.tenant_id = s.tenant_id AND f.form_id = s.form_id AND f.id = s.form_version_id
    WHERE s.tenant_id = $1 AND s.id > $2 ORDER BY s.id LIMIT $3
  `, [tenantIdSchema.parse(tenantId), cursor, size + 1]))
  const batch = rows.slice(0, size)
  let sealRequired = 0
  let sealedWithPlaintext = 0
  for (const response of batch) {
    const schema = migrateSchema(response.schema)
    if (!schema.success) throw new WfError('db.invalid_form_schema', 'The stored form schema is invalid')
    if (!Object.values(schema.data.nodes).some(node => node.kind === 'field' && node.sensitive)) continue
    const { sensitive } = partitionResponseValues(schema.data, response.values)
    if (Object.keys(sensitive).length === 0) continue
    if (response.sealed) sealedWithPlaintext++
    else sealRequired++
  }
  return { scanned: batch.length, sealRequired, sealedWithPlaintext, next: rows.length > size ? batch.at(-1)?.id ?? null : null }
}
