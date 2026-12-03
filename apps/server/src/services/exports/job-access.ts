import { readTenantPermissions, WfError } from '@wrongform/kernel'
import type { DatabasePools, PermissionSet, SqlExecutor } from '@wrongform/kernel'
import { requireFormPermission } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { requireTenantJobIdentity } from '../tenancy/job-identity.js'
import { currentTenantPermissions } from '../tenancy/tenant-management.js'

const exportPermissions = new Set(['submissions:read', 'submissions:export'])

export async function requireExportJobAccess(database: Pick<DatabasePools, 'withPlatform'>, tx: SqlExecutor,
  scope: Omit<FormScope, 'permissions'>, formId: string) {
  const { tenantId, actor } = scope
  await requireTenantJobIdentity(database, tx, scope)

  const permissions: PermissionSet | null = actor.kind === 'user' ? await readTenantPermissions(tx, actor.id, tenantId) : {
    tenant: await currentTenantPermissions(tx, { ...scope, permissions: { tenant: exportPermissions, workspaces: new Map() } }),
    workspaces: new Map(),
  }
  if (!permissions) throw new WfError('auth.forbidden', 'An active tenant membership is required')
  const formScope = { ...scope, permissions }
  const form = await loadForm(tx, formScope, formId, 'submissions:read', true)
  requireFormPermission(formScope, 'submissions:export', form.workspaceId)
  return { form, permissions }
}
