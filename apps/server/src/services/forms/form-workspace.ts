import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { Permission, SqlExecutor } from '@wrongform/kernel'
import { requireFormPermission, requireFormWorkspace } from './form-access.js'
import type { FormScope } from './form-access.js'

const projectedWorkspace = v.object({
  id: v.string(), parentId: v.string().nullable(), name: v.string(),
  createdAt: v.string(), revision: v.string(), depth: v.number().int().min(0),
})

export async function prepareFormWorkspace(tx: SqlExecutor, authority: SqlExecutor, scope: FormScope, permission: Permission, workspaceId: string) {
  if (tx === authority) return requireFormWorkspace(tx, scope, permission, workspaceId, true)
  requireFormPermission(scope, permission, workspaceId)
  const rows = await authority.query(`
    WITH RECURSIVE ancestry AS (
      SELECT id, parent_id, ARRAY[id] AS visited, 0 AS depth FROM core.workspaces
      WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL
      UNION ALL
      SELECT parent.id, parent.parent_id, child.visited || parent.id, child.depth + 1
      FROM ancestry child JOIN core.workspaces parent ON parent.tenant_id = $1 AND parent.id = child.parent_id
      WHERE parent.archived_at IS NULL AND NOT parent.id = ANY(child.visited)
    )
    SELECT w.id, w.parent_id AS "parentId", w.name, w.created_at::text AS "createdAt", w.revision::text AS revision, a.depth
    FROM ancestry a JOIN core.workspaces w ON w.tenant_id = $1 AND w.id = a.id AND w.archived_at IS NULL
    ORDER BY w.id FOR SHARE OF w
  `, [scope.tenantId, workspaceId])
  const ancestry = rows.map(row => projectedWorkspace.parse(row)).sort((left, right) => left.depth - right.depth)
  if (ancestry[0]?.id !== workspaceId) throw new WfError('workspace.not_found', 'The workspace was not found')
  if (ancestry.at(-1)?.parentId !== null || ancestry.some((row, index) => row.parentId !== (ancestry[index + 1]?.id ?? null))) {
    throw new WfError('conflict.workspace_lineage', 'The workspace is outside the active tree')
  }
  await tx.query(`
    INSERT INTO core.workspaces (id, tenant_id, parent_id, name, created_at, revision)
    SELECT w.id, $1, w."parentId", w.name, w."createdAt", w.revision
    FROM pg_catalog.jsonb_to_recordset($2::text::jsonb)
      AS w(id text, "parentId" text, name text, "createdAt" timestamptz, revision bigint, depth integer)
    ORDER BY w.depth DESC
    ON CONFLICT (tenant_id, id) DO NOTHING
  `, [scope.tenantId, JSON.stringify(ancestry)])
  await requireFormWorkspace(tx, scope, permission, workspaceId)
}
