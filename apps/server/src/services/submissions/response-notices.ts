import { latestSubmissionNumberSchema } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { withFormReadScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'

export async function readLatestSubmissionNumber(tx: SqlExecutor, scope: {
  readonly tenantId: string
  readonly formId: string
  readonly workspaceId: string
}) {
  const [row] = await tx.query(`
    SELECT GREATEST(
      COALESCE(c.last_number, 0),
      COALESCE((SELECT s.number FROM core.submissions s
        WHERE s.tenant_id = $1 AND s.form_id = $2 ORDER BY s.number DESC LIMIT 1), 0)
    )::float8 AS "latestNumber"
    FROM core.forms f
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    LEFT JOIN core.form_submission_counters c ON c.tenant_id = f.tenant_id AND c.form_id = f.id
    WHERE f.tenant_id = $1 AND f.id = $2 AND f.workspace_id = $3 AND f.deleted_at IS NULL
  `, [scope.tenantId, scope.formId, scope.workspaceId])
  if (!row) throw new WfError('forms.not_found', 'The form was not found')
  return latestSubmissionNumberSchema.parse(row.latestNumber)
}

export function createResponseNoticeReader(kernel: Pick<WrongformKernel, 'events' | 'requests'>, content?: Pick<TenantContentReader, 'read'>) {
  const withScope = withFormReadScope(kernel, content)
  return (formId: string) => withScope(async (tx, scope, authority) => {
    const form = await loadForm(tx, scope, formId, 'submissions:read', false, authority)
    return readLatestSubmissionNumber(tx, { tenantId: scope.tenantId, formId, workspaceId: form.workspaceId })
  })
}
