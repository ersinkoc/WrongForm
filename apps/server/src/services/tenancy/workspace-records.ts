import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { workspaceIdSchema, workspaceSchema } from '../../api/schemas/tenant-workspaces.js'
import type { HttpParameter } from '../../http/route.js'
import { revisionColumn, versioned } from './record-revision.js'

export const workspacePath = '/api/v1/workspaces/{id}'
export const workspaceId: HttpParameter = { in: 'path', name: 'id', required: true, schema: workspaceIdSchema }
export const workspaceColumns = 'id, parent_id AS "parentId", name, created_at AS "createdAt"'
const workspaceRow = workspaceSchema.extend({ createdAt: v.date() })
const lineageRow = v.strictObject({ found: v.boolean(), rooted: v.boolean(), cycle: v.boolean(), permissions: v.array(v.string()) })

export function readWorkspace(row: unknown) {
  const record = workspaceRow.parse(row)
  return { ...record, createdAt: record.createdAt.toISOString() }
}

export async function loadWorkspace(sql: SqlExecutor, tenantId: string, id: string, lock = false) {
  const [row] = await sql.query(`
    SELECT ${workspaceColumns}, ${revisionColumn}
    FROM core.workspaces WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL
    ${lock ? 'FOR UPDATE' : ''}
  `, [tenantId, id])
  return versioned('workspace', row, readWorkspace)
}

export async function parentPermissions(sql: SqlExecutor, tenantId: string, parentId: string, movingId: string | null) {
  const [row] = await sql.query(`
    WITH RECURSIVE ancestors (id, parent_id) AS (
      SELECT id, parent_id FROM core.workspaces WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL
      UNION
      SELECT w.id, w.parent_id FROM core.workspaces w JOIN ancestors a ON w.id = a.parent_id
      WHERE w.tenant_id = $1 AND w.archived_at IS NULL
    )
    SELECT EXISTS (SELECT FROM ancestors WHERE id = $2) AS found,
           EXISTS (SELECT FROM ancestors WHERE parent_id IS NULL) AS rooted,
           EXISTS (SELECT FROM ancestors WHERE id = $3) AS cycle,
           ARRAY(SELECT DISTINCT expansions.permission
                 FROM core.workspace_grants g JOIN ancestors a ON a.id = g.workspace_id
                 CROSS JOIN LATERAL unnest(g.permissions) AS expansions(permission)
                 WHERE g.tenant_id = $1 AND g.revoked_at IS NULL) AS permissions
  `, [tenantId, parentId, movingId])
  const result = lineageRow.parse(row)
  if (!result.found) throw new WfError('workspace.not_found', 'The parent workspace was not found')
  if (result.cycle) throw new WfError('conflict.workspace_cycle', 'The move would create a workspace cycle')
  if (!result.rooted) throw new WfError('conflict.workspace_lineage', 'The parent workspace is outside the active tree')
  return result.permissions
}
