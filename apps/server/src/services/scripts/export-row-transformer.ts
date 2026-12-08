import { v } from '@oxog/vld'
import { exportTransformerOption } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import type { ExportColumn, ExportRow, SqlExecutor } from '@wrongform/kernel'
import { createTenantScriptEvaluator } from '@wrongform/script-sandbox'
import { scriptId } from '../../api/schemas/tenant-scripts.js'
import type { ExportTables } from '../exports/repeat.js'
import { mapExportRows } from '../exports/row-hook.js'

export const exportTransformerLock = v.strictObject({
  id: scriptId, version: v.number().int().min(1).max(2_147_483_647), sourceHash: v.string().regex(/^[0-9a-f]{64}$/u),
})
export type ExportTransformerLock = v.infer<typeof exportTransformerLock>
const outputCells = v.array(v.json<ExportRow[string]>())
const failed = () => new WfError('export.transform_failed', 'The selected export transformer could not complete')

export async function activeExportTransformers(tx: SqlExecutor, tenantId: string) {
  return v.array(exportTransformerOption).parse(await tx.query(`
    SELECT id, name FROM core.tenant_scripts
    WHERE tenant_id = $1 AND kind = 'export' AND status = 'active' AND active_version IS NOT NULL
    ORDER BY name, id
  `, [tenantId]))
}

export async function pinExportTransformer(tx: SqlExecutor, tenantId: string, id: string) {
  const [active] = await tx.query(`
    SELECT s.id, version.version, version.source_hash AS "sourceHash"
    FROM core.tenant_scripts s
    JOIN core.tenant_script_versions version ON version.tenant_id = s.tenant_id
      AND version.script_id = s.id AND version.version = s.active_version
    WHERE s.tenant_id = $1 AND s.id = $2 AND s.kind = 'export' AND s.status = 'active'
  `, [tenantId, id])
  if (!active) throw new WfError('validation.export_transformer', 'Choose an active export transformer in this organization')
  return exportTransformerLock.parse(active)
}

export async function applyExportTransformer(tx: SqlExecutor, tenantId: string, lock: ExportTransformerLock,
  locale: string, selection: ExportTables) {
  const [record] = await tx.query(`
    SELECT version.source FROM core.tenant_scripts s
    JOIN core.tenant_script_versions version ON version.tenant_id = s.tenant_id AND version.script_id = s.id
      AND version.version = $3 AND version.source_hash = $4
    WHERE s.tenant_id = $1 AND s.id = $2 AND s.kind = 'export'
  `, [tenantId, lock.id, lock.version, lock.sourceHash])
  const parsed = v.string().safeParse(record?.source)
  if (!parsed.success) throw failed()
  const source = parsed.data
  const evaluate = await createTenantScriptEvaluator()
  async function* rows(input: AsyncIterable<ExportRow>, definition: readonly ExportColumn[]) {
    const columns = definition.map(({ key }) => key)
    for await (const record of input) {
      const row = columns.map(key => record[key] ?? null)
      const result = evaluate({ source, locale, inputJson: JSON.stringify({ columns, row }) })
      if (!result.ok) throw failed()
      const cells = outputCells.safeParse(JSON.parse(result.outputJson))
      if (!cells.success || cells.data.length !== columns.length) throw failed()
      yield Object.fromEntries(columns.map((key, index) => [key, cells.data[index] ?? null]))
    }
  }
  return mapExportRows(selection, rows)
}
