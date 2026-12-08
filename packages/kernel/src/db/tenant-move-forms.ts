import { v } from '@oxog/vld'
import { WfError } from '../errors.js'
import type { SqlExecutor } from './pools.js'

const tables = [
  ['workspaces', ['id']], ['themes', ['id']], ['blocks', ['id']], ['block_versions', ['block_id', 'version']],
  ['forms', ['id']], ['form_versions', ['id']], ['form_transactions', ['form_id', 'tx_id']],
  ['form_ops', ['form_id', 'rev']], ['form_pruned_op_ids', ['form_id', 'op_id']], ['access_links', ['id']],
] as const
type FormTable = typeof tables[number]

const pageSize = 100
const rowPayload = v.array(v.strictObject({ payload: v.string() }))
const insertedIds = v.array(v.strictObject({ id: v.string() }))
const rowLayout = v.array(v.strictObject({
  name: v.string(),
  type: v.string(),
  generated: v.string(),
  identity: v.string(),
}))
const serializationSettings = `SELECT set_config('TimeZone', 'UTC', true), set_config('DateStyle', 'ISO, YMD', true),
  set_config('bytea_output', 'hex', true), set_config('extra_float_digits', '3', true)`

async function readRowLayout(sql: SqlExecutor, table: string) {
  return rowLayout.parse(await sql.query(`
    SELECT attname::text AS name, pg_catalog.format_type(atttypid, atttypmod) AS type,
           attgenerated::text AS generated, attidentity::text AS identity
    FROM pg_catalog.pg_attribute
    WHERE attrelid = $1::text::regclass AND attnum > 0 AND NOT attisdropped
    ORDER BY attnum`, [table]))
}

function targetConflict(table: string): WfError {
  return new WfError('db.tenant_move_target_data_conflict', `The target ${table} differs from the selected tenant snapshot`)
}

function formTableSelection([table, keys]: FormTable): string {
  if (table === 'workspaces') return `
    WITH RECURSIVE tree(id, depth) AS (
      SELECT id, 0 FROM core.workspaces WHERE tenant_id = $1 AND parent_id IS NULL
      UNION ALL
      SELECT child.id, tree.depth + 1
      FROM tree JOIN core.workspaces AS child ON child.tenant_id = $1 AND child.parent_id = tree.id
    )
    SELECT workspace::text AS payload
    FROM tree JOIN core.workspaces AS workspace ON workspace.tenant_id = $1 AND workspace.id = tree.id
    ORDER BY tree.depth, tree.id`
  return `SELECT row::text AS payload FROM core.${table} AS row WHERE tenant_id = $1 ORDER BY ${keys.join(', ')}`
}

function pageRecords(table: string): string {
  // PostgreSQL composite text retains SQL NULL and JSON null separately.
  return `WITH page AS (
    SELECT item.payload::${table} AS value, item.position
    FROM pg_catalog.jsonb_array_elements_text($2::text::jsonb) WITH ORDINALITY AS item(payload, position)
  )`
}

async function restoreGeneratedLinks(source: SqlExecutor, target: SqlExecutor, tenantId: string, ids: readonly string[]) {
  const rows = rowPayload.parse(await source.query(`
    SELECT link::text AS payload FROM core.access_links AS link
    WHERE tenant_id = $1 AND form_id = ANY($2::text[]) AND kind = 'public'`, [tenantId, ids]))
  if (rows.length !== ids.length) {
    throw new WfError('db.tenant_move_source_data_conflict', 'A source form does not have its default public link')
  }
  const result = await target.query(`${pageRecords('core.access_links')}
    UPDATE core.access_links AS stored
    SET (slug, prefill, locked_keys, max_submissions, used_count, opens_at, closes_at,
         status, created_by, created_at, updated_at) =
        ((page.value).slug, (page.value).prefill, (page.value).locked_keys, (page.value).max_submissions,
         (page.value).used_count, (page.value).opens_at, (page.value).closes_at, (page.value).status,
         (page.value).created_by, (page.value).created_at, (page.value).updated_at)
    FROM page
    WHERE stored.tenant_id = $1 AND (page.value).tenant_id = $1 AND stored.kind = 'public'
      AND stored.id = (page.value).id AND stored.form_id = (page.value).form_id AND stored.form_id = ANY($3::text[])
    RETURNING stored.id`, [tenantId, JSON.stringify(rows.map(row => row.payload)), ids])
  if (result.length !== ids.length) throw targetConflict('core.access_links')
}

async function copyTable(source: SqlExecutor, target: SqlExecutor, tenantId: string, definition: FormTable) {
  const [name, keys] = definition
  const table = `core.${name}`
  if (name !== 'access_links') await target.query(`LOCK TABLE ${table} IN SHARE ROW EXCLUSIVE MODE`)
  const sourceLayout = await readRowLayout(source, table)
  const targetLayout = await readRowLayout(target, table)
  if (sourceLayout.length === 0 || sourceLayout.some(column => column.generated || column.identity) ||
      JSON.stringify(sourceLayout) !== JSON.stringify(targetLayout)) {
    throw new WfError('db.tenant_move_inventory_mismatch', `The column layout for ${table} must match`)
  }
  const [other] = await target.query(`SELECT EXISTS (SELECT FROM ${table} WHERE tenant_id IS DISTINCT FROM $1) AS foreign`, [tenantId])
  if (other?.foreign !== false) throw targetConflict(table)
  await source.query(`DECLARE wf_move_forms NO SCROLL CURSOR FOR ${formTableSelection(definition)}`, [tenantId])
  let count = 0
  for (;;) {
    const rows = rowPayload.parse(await source.query(`FETCH FORWARD ${pageSize} FROM wf_move_forms`))
    if (rows.length === 0) break
    const params = [tenantId, JSON.stringify(rows.map(row => row.payload))]
    const page = pageRecords(table)
    const inserted = await target.query(`${page}
      INSERT INTO ${table} SELECT (page.value).* FROM page
      WHERE (page.value).tenant_id = $1 ORDER BY page.position
      ON CONFLICT DO NOTHING${name === 'forms' ? ' RETURNING id' : ''}`, params)
    if (name === 'forms' && inserted.length > 0) {
      await restoreGeneratedLinks(source, target, tenantId, insertedIds.parse(inserted).map(({ id }) => id))
    }
    const match = keys.map(key => `stored.${key} = (page.value).${key}`).join(' AND ')
    const [check] = await target.query(`${page}
      SELECT EXISTS (
        SELECT FROM page LEFT JOIN ${table} AS stored ON stored.tenant_id = $1 AND ${match}
        WHERE stored.tenant_id IS NULL OR stored::text COLLATE "C" IS DISTINCT FROM page.value::text COLLATE "C"
      ) AS conflict`, params)
    if (check?.conflict !== false) throw targetConflict(table)
    count += rows.length
  }
  await source.query('CLOSE wf_move_forms')
  const countQuery = `SELECT count(*)::text AS count FROM ${table} WHERE tenant_id = $1`
  if (name === 'workspaces') {
    const [sourceTotal] = await source.query(countQuery, [tenantId])
    if (sourceTotal?.count !== String(count)) {
      throw new WfError('db.tenant_move_source_data_conflict', 'The source workspace tree does not contain every workspace')
    }
  }
  const [targetTotal] = await target.query(countQuery, [tenantId])
  if (targetTotal?.count !== String(count)) throw targetConflict(table)
  return count
}

export async function copyFormContent(source: SqlExecutor, target: SqlExecutor, tenantId: string): Promise<Record<string, number>> {
  await source.query(serializationSettings)
  await target.query(serializationSettings)
  await target.query('LOCK TABLE core.access_links IN SHARE ROW EXCLUSIVE MODE')
  const counts: [string, number][] = []
  for (const definition of tables) counts.push([definition[0], await copyTable(source, target, tenantId, definition)])
  return Object.fromEntries(counts)
}
