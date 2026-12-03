import { v } from '@oxog/vld'
import type { SqlExecutor } from '@wrongform/kernel'

const indexedRow = v.object({ rowKey: v.string(), data: v.record(v.unknown()) })

export async function searchDatasetRows(tx: SqlExecutor, tenantId: string, source: {
  readonly datasetKey: string
  readonly labelColumn: string
}, page: {
  readonly q: string
  readonly after: string | null
  readonly limit: number
}) {
  const prefix = page.q.replace(/[\\%_]/gu, '\\$&')
  const rows = await tx.query(`
    WITH matching AS MATERIALIZED (
      SELECT search.tenant_id, search.dataset_id, search.version, search.row_key
      FROM core.datasets AS ds
      JOIN core.dataset_search AS search ON search.tenant_id = ds.tenant_id AND search.dataset_id = ds.id
        AND search.version = ds.active_version AND search.column_key = $3
      WHERE ds.tenant_id = $1 AND ds.key = $2 AND ds.archived_at IS NULL
        AND ($4::text IS NULL OR search.row_key > $4) AND search.search_text LIKE lower($5::text) || '%'
      ORDER BY search.row_key LIMIT $6
    )
    SELECT matching.row_key AS "rowKey", rows.data
    FROM matching JOIN core.dataset_rows AS rows ON rows.tenant_id = matching.tenant_id AND rows.dataset_id = matching.dataset_id
      AND rows.version = matching.version AND rows.row_key = matching.row_key
    ORDER BY matching.row_key
  `, [tenantId, source.datasetKey, source.labelColumn, page.after, prefix, page.limit])
  return rows.map(row => indexedRow.parse(row))
}

export async function indexDatasetVersion(tx: SqlExecutor, tenantId: string, datasetId: string, version: number,
  textColumns: readonly string[]): Promise<void> {
  if (!textColumns.length) return
  await tx.query(`
    INSERT INTO core.dataset_search (tenant_id, dataset_id, version, column_key, row_key, search_text)
    SELECT rows.tenant_id, rows.dataset_id, rows.version, cols.key, rows.row_key, lower(left(rows.data->>cols.key, 256))
    FROM core.dataset_rows AS rows CROSS JOIN unnest($4::text[]) AS cols(key)
    WHERE rows.tenant_id = $1 AND rows.dataset_id = $2 AND rows.version = $3 AND jsonb_typeof(rows.data->cols.key) = 'string'
  `, [tenantId, datasetId, version, textColumns])
}

export async function readSelectedDatasetRows(tx: SqlExecutor, tenantId: string, source: {
  readonly datasetId: string
  readonly version: number
  readonly valueColumn: string
}, values: readonly (string | number)[], after: string | null, limit: number) {
  const rows = await tx.query(`
    SELECT row_key AS "rowKey", data FROM core.dataset_rows
    WHERE tenant_id = $1 AND dataset_id = $2 AND version = $3 AND ($4::text IS NULL OR row_key > $4)
      AND data->($5::text) IN (SELECT value FROM jsonb_array_elements($6::text::jsonb))
    ORDER BY row_key LIMIT $7
  `, [tenantId, source.datasetId, source.version, after, source.valueColumn, JSON.stringify(values), limit])
  return rows.map(row => indexedRow.parse(row))
}
