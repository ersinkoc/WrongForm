import { v } from '@oxog/vld'
import { WfError } from '../errors.js'
import { pluginDatabaseNames } from '../plugins/database-names.js'
import type { SqlExecutor } from './pools.js'

const pageSize = 100
const storagePage = v.strictObject({
  payload: v.string(),
  lastKey: v.string().nullable(),
  size: v.number().int().min(0).max(pageSize),
})

// Bind PostgreSQL's JSON text as text so the driver does not encode it as a JSON string.
const recordset = 'pg_catalog.jsonb_to_recordset($2::text::jsonb) AS page(key text, value text, expires_at timestamptz)'

function dataConflict(): WfError {
  return new WfError('db.tenant_move_target_data_conflict', 'The target contains plugin storage that differs from the selected tenant snapshot')
}

export async function copyPluginStorageTable(source: SqlExecutor, target: SqlExecutor, targetAuthority: SqlExecutor,
  tenantId: string, pluginId: string): Promise<number> {
  const { schema } = pluginDatabaseNames(pluginId)
  const table = `"${schema}".kv`
  await target.query(`LOCK TABLE ${table} IN SHARE ROW EXCLUSIVE MODE`)
  const [unrelated] = await targetAuthority.query(`
    SELECT EXISTS (SELECT FROM ${table} WHERE tenant_id IS DISTINCT FROM $1) AS foreign`, [tenantId])
  if (unrelated?.foreign !== false) throw dataConflict()
  let cursor: string | null = null
  let copied = 0
  for (;;) {
    const [pageRow] = await source.query(`
      WITH page AS (
        SELECT key, value::text, expires_at FROM ${table}
        WHERE tenant_id = $1 AND ($2::text IS NULL OR key COLLATE "C" > $2::text COLLATE "C")
        ORDER BY key COLLATE "C" LIMIT $3
      )
      SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(page))::text, '[]') AS payload,
             max(key COLLATE "C") AS "lastKey", count(*)::int AS size FROM page`, [tenantId, cursor, pageSize])
    const page = storagePage.parse(pageRow)
    if (page.size === 0) break
    await target.query(`
      INSERT INTO ${table} (tenant_id, key, value, expires_at)
      SELECT $1, page.key, page.value::jsonb, page.expires_at FROM ${recordset}
      ON CONFLICT (tenant_id, key) DO NOTHING`, [tenantId, page.payload])
    const [check] = await target.query(`
      SELECT EXISTS (
        SELECT FROM ${recordset}
        LEFT JOIN ${table} AS stored ON stored.tenant_id = $1 AND stored.key = page.key
        WHERE stored.key IS NULL OR stored.value IS DISTINCT FROM page.value::jsonb OR stored.expires_at IS DISTINCT FROM page.expires_at
      ) AS conflict`, [tenantId, page.payload])
    if (check?.conflict !== false) throw dataConflict()
    copied += page.size
    cursor = v.string().parse(page.lastKey)
  }
  const [total] = await target.query(`SELECT count(*)::text AS count FROM ${table} WHERE tenant_id = $1`, [tenantId])
  if (total?.count !== String(copied)) throw dataConflict()
  return copied
}
