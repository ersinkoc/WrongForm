import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { allowedFormWorkspaces, requireFormPermission, requireFormWorkspace } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'

export const sourceJoin = `
  FROM core.submissions s
  JOIN core.forms a ON a.tenant_id = s.tenant_id AND a.id = s.form_id AND a.deleted_at IS NULL
  JOIN core.workspaces w ON w.tenant_id = a.tenant_id AND w.id = a.workspace_id AND w.archived_at IS NULL`
export const activeSource = 's.deleted_at IS NULL AND s.anonymized_at IS NULL'
export const documentJoin = `
  JOIN core.documents d ON d.tenant_id = s.tenant_id AND d.submission_id = s.id
  JOIN core.document_templates t ON t.tenant_id = d.tenant_id AND t.id = d.template_id
  LEFT JOIN core.files f ON f.tenant_id = d.tenant_id AND f.id = d.file_id AND f.owner_type = 'document' AND f.owner_id = d.id
    AND f.mime = 'application/pdf' AND f.status = 'clean' AND f.sha256 = d.sha256`

export async function authorizeDocumentWorkspace(tx: SqlExecutor, authority: SqlExecutor, scope: FormScope, workspaceId: string, lock = false) {
  if (tx === authority) requireFormPermission(scope, 'documents:read', workspaceId)
  else await requireFormWorkspace(authority, scope, 'documents:read', workspaceId, lock)
}

export async function findDocument(tx: SqlExecutor, scope: FormScope, id: string, columns: string, lock = false, authority = tx) {
  const workspaces = allowedFormWorkspaces(scope, 'submissions:read')
  const [stored] = await tx.query(`SELECT w.id AS "workspaceId", ${columns} ${sourceJoin} ${documentJoin}
    WHERE s.tenant_id = $1 AND d.id = $2 AND ($3::text[] IS NULL OR w.id = ANY($3)) AND ${activeSource}
    ${lock ? 'FOR UPDATE OF d FOR SHARE OF s, a, w' : ''}`,
  [scope.tenantId, id, workspaces])
  if (!stored) throw new WfError('documents.not_found', 'The document was not found')
  const { workspaceId: workspace, ...record } = stored
  const workspaceId = v.string().parse(workspace)
  await authorizeDocumentWorkspace(tx, authority, scope, workspaceId, lock)
  return { record, workspaceId }
}
