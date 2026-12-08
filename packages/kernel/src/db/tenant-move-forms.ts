import { WfError } from '../errors.js'
import { copyTenantTable, tenantMovePageRecords, tenantMoveRowPayload, tenantMoveSerializationSettings, tenantMoveTargetConflict } from './tenant-move-rows.js'
import type { SqlExecutor } from './pools.js'

const tables = [
  ['workspaces', ['id']], ['themes', ['id']], ['blocks', ['id']], ['block_versions', ['block_id', 'version']],
  ['forms', ['id']], ['form_versions', ['id']], ['form_transactions', ['form_id', 'tx_id']],
  ['form_ops', ['form_id', 'rev']], ['form_pruned_op_ids', ['form_id', 'op_id']], ['access_links', ['id']],
] as const

const workspaceSelection = `
    WITH RECURSIVE tree(id, depth) AS (
      SELECT id, 0 FROM core.workspaces WHERE tenant_id = $1 AND parent_id IS NULL
      UNION ALL
      SELECT child.id, tree.depth + 1
      FROM tree JOIN core.workspaces AS child ON child.tenant_id = $1 AND child.parent_id = tree.id
    )
    SELECT workspace::text AS payload
    FROM tree JOIN core.workspaces AS workspace ON workspace.tenant_id = $1 AND workspace.id = tree.id
    ORDER BY tree.depth, tree.id`

async function restoreGeneratedLinks(source: SqlExecutor, target: SqlExecutor, tenantId: string, ids: readonly string[]) {
  const rows = tenantMoveRowPayload.parse(await source.query(`
    SELECT link::text AS payload FROM core.access_links AS link
    WHERE tenant_id = $1 AND form_id = ANY($2::text[]) AND kind = 'public'`, [tenantId, ids]))
  if (rows.length !== ids.length) {
    throw new WfError('db.tenant_move_source_data_conflict', 'A source form does not have its default public link')
  }
  const result = await target.query(`${tenantMovePageRecords('core.access_links')}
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
  if (result.length !== ids.length) throw tenantMoveTargetConflict('core.access_links')
}

export async function copyFormContent(source: SqlExecutor, target: SqlExecutor, tenantId: string): Promise<Record<string, number>> {
  await source.query(tenantMoveSerializationSettings)
  await target.query(tenantMoveSerializationSettings)
  await target.query('LOCK TABLE core.access_links IN SHARE ROW EXCLUSIVE MODE')
  const counts: [string, number][] = []
  for (const [name, keys] of tables) {
    const count = await copyTenantTable(source, target, tenantId, {
      name, keys,
      ...(name === 'workspaces' && { selection: workspaceSelection }),
      ...(name === 'access_links' && { targetLocked: true }),
      ...(name === 'forms' && { afterInsert: ids => restoreGeneratedLinks(source, target, tenantId, ids) }),
    })
    counts.push([name, count])
  }
  return Object.fromEntries(counts)
}
