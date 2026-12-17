import { v } from '@oxog/vld'
import { WfError } from '../errors.js'
import type { SqlExecutor } from './pools.js'

const pageSize = 100
export const tenantMoveRowPayload = v.array(v.strictObject({ payload: v.string() }))
const insertedIds = v.array(v.strictObject({ id: v.string() }))
const rowLayout = v.array(v.strictObject({
  name: v.string(),
  type: v.string(),
  generated: v.string(),
  identity: v.string(),
}))
export const tenantMoveSerializationSettings = `SELECT set_config('TimeZone', 'UTC', true), set_config('DateStyle', 'ISO, YMD', true),
  set_config('bytea_output', 'hex', true), set_config('extra_float_digits', '3', true)`

async function readRowLayout(sql: SqlExecutor, table: string) {
  return rowLayout.parse(await sql.query(`
    SELECT attname::text AS name, pg_catalog.format_type(atttypid, atttypmod) AS type,
           attgenerated::text AS generated, attidentity::text AS identity
    FROM pg_catalog.pg_attribute
    WHERE attrelid = $1::text::regclass AND attnum > 0 AND NOT attisdropped
    ORDER BY attnum`, [table]))
}

export function tenantMoveTargetConflict(table: string): WfError {
  return new WfError('db.tenant_move_target_data_conflict', `The target ${table} differs from the selected tenant snapshot`, { table })
}

export async function verifyTenantMoveIndex(target: SqlExecutor, tenantId: string, table: string, index: string, columns: string) {
  const [check] = await target.query(`
    WITH expected AS (SELECT ${columns} FROM core.${table} WHERE tenant_id = $1),
         actual AS (SELECT ${columns} FROM core.${index} WHERE tenant_id = $1)
    SELECT (
      EXISTS (SELECT FROM core.${index} WHERE tenant_id IS DISTINCT FROM $1)
      OR EXISTS (SELECT FROM expected FULL JOIN actual ON expected.id = actual.id WHERE expected IS DISTINCT FROM actual)
    ) AS mismatch`, [tenantId])
  if (check?.mismatch !== false) throw tenantMoveTargetConflict(`core.${index}`)
}

export function tenantMovePageRecords(table: string): string {
  // PostgreSQL composite text retains SQL NULL and JSON null separately.
  return `WITH page AS (
    SELECT item.payload::${table} AS value, item.position
    FROM pg_catalog.jsonb_array_elements_text($2::text::jsonb) WITH ORDINALITY AS item(payload, position)
  )`
}

const tenantParentKeys = { workspaces: 'parent_id', comments: 'parent_id', webhook_deliveries: 'replay_of' } as const

export function tenantMoveTreeSelection(table: keyof typeof tenantParentKeys): string {
  const parentKey = tenantParentKeys[table]
  return `WITH RECURSIVE tree(id, depth) AS (
    SELECT id, 0 FROM core.${table} WHERE tenant_id = $1 AND ${parentKey} IS NULL
    UNION ALL
    SELECT child.id, tree.depth + 1 FROM tree
    JOIN core.${table} AS child ON child.tenant_id = $1 AND child.${parentKey} = tree.id
  )
  SELECT row::text AS payload FROM tree
  JOIN core.${table} AS row ON row.tenant_id = $1 AND row.id = tree.id
  ORDER BY tree.depth, tree.id`
}

interface TenantTableCopy {
  readonly schema?: 'plugin_analytics'
  readonly name: string
  readonly keys: readonly string[]
  readonly identity?: 'ordinal'
  readonly selection?: string
  readonly subset?: string
  readonly targetLocked?: true
  readonly allowPlatformRows?: true
  readonly afterInsert?: (ids: readonly string[]) => Promise<void>
}

export async function copyTenantTable(source: SqlExecutor, target: SqlExecutor, tenantId: string, definition: TenantTableCopy) {
  const { schema = 'core', name, keys, selection, subset, targetLocked, allowPlatformRows, afterInsert, identity } = definition
  const table = `${schema}.${name}`
  if (!targetLocked) await target.query(`LOCK TABLE ${table} IN SHARE ROW EXCLUSIVE MODE`)
  const sourceLayout = await readRowLayout(source, table)
  const targetLayout = await readRowLayout(target, table)
  const identities = sourceLayout.filter(column => column.identity)
  const validIdentity = identity
    ? identities.length === 1 && identities[0]?.name === identity && identities[0].identity === 'a'
    : identities.length === 0
  if (sourceLayout.length === 0 || sourceLayout.some(column => column.generated) || !validIdentity ||
      JSON.stringify(sourceLayout) !== JSON.stringify(targetLayout)) {
    throw new WfError('db.tenant_move_inventory_mismatch', `The column layout for ${table} must match`)
  }
  const foreignTenant = allowPlatformRows ? 'tenant_id <> $1' : 'tenant_id IS DISTINCT FROM $1'
  const foreignRow = subset ? `${foreignTenant} OR NOT (${subset})` : foreignTenant
  const [other] = await target.query(`SELECT EXISTS (SELECT FROM ${table} WHERE ${foreignRow}) AS foreign`, [tenantId])
  if (other?.foreign !== false) throw tenantMoveTargetConflict(table)
  const sourceScope = subset ? `tenant_id = $1 AND (${subset})` : 'tenant_id = $1'
  const readRows = selection ??
    `SELECT row::text AS payload FROM ${table} AS row WHERE ${sourceScope} ORDER BY ${keys.join(', ')}`
  await source.query(`DECLARE wf_move_rows NO SCROLL CURSOR FOR ${readRows}`, [tenantId])
  let count = 0
  for (;;) {
    const rows = tenantMoveRowPayload.parse(await source.query(`FETCH FORWARD ${pageSize} FROM wf_move_rows`))
    if (rows.length === 0) break
    const params = [tenantId, JSON.stringify(rows.map(row => row.payload))]
    const page = tenantMovePageRecords(table)
    const inserted = await target.query(`${page}
      INSERT INTO ${table}${identity ? ' OVERRIDING SYSTEM VALUE' : ''} SELECT (page.value).* FROM page
      WHERE (page.value).tenant_id = $1 ORDER BY page.position
      ON CONFLICT DO NOTHING${afterInsert ? ' RETURNING id' : ''}`, params)
    if (afterInsert && inserted.length > 0) {
      await afterInsert(insertedIds.parse(inserted).map(({ id }) => id))
    }
    const match = keys.map(key => `stored.${key} = (page.value).${key}`).join(' AND ')
    const [check] = await target.query(`${page}
      SELECT EXISTS (
        SELECT FROM page LEFT JOIN ${table} AS stored ON stored.tenant_id = $1 AND ${match}
        WHERE stored.tenant_id IS NULL OR stored::text COLLATE "C" IS DISTINCT FROM page.value::text COLLATE "C"
      ) AS conflict`, params)
    if (check?.conflict !== false) throw tenantMoveTargetConflict(table)
    count += rows.length
  }
  await source.query('CLOSE wf_move_rows')
  const countQuery = `SELECT count(*)::text AS count FROM ${table} WHERE tenant_id = $1`
  if (selection || subset) {
    const [sourceTotal] = await source.query(`SELECT count(*)::text AS count FROM ${table} WHERE ${sourceScope}`, [tenantId])
    if (sourceTotal?.count !== String(count)) {
      throw new WfError('db.tenant_move_source_data_conflict', `The source selection for ${table} does not contain every tenant row`)
    }
  }
  const [targetTotal] = await target.query(countQuery, [tenantId])
  if (targetTotal?.count !== String(count)) throw tenantMoveTargetConflict(table)
  return count
}
