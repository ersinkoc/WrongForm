import type { DatabasePools, SqlExecutor } from '@wrongform/kernel'
import { requireFormPermission, requireFormWorkspace } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { requireTenantJobPermissions } from '../tenancy/job-identity.js'

const exportPermissions = new Set(['submissions:read', 'submissions:export'])

export async function requireExportJobAccess(database: Pick<DatabasePools, 'withPlatform'>, tx: SqlExecutor,
  scope: Omit<FormScope, 'permissions'>, formId: string, authority = tx) {
  const permissions = await requireTenantJobPermissions(database, authority, scope, exportPermissions)
  const formScope = { ...scope, permissions }
  const form = await loadForm(tx, formScope, formId, 'submissions:read', true, authority)
  if (tx === authority) requireFormPermission(formScope, 'submissions:export', form.workspaceId)
  else await requireFormWorkspace(authority, formScope, 'submissions:export', form.workspaceId, true)
  return { form, permissions }
}
