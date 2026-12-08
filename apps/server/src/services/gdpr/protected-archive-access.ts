import { can, readTenantPermissions, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { currentTenantPermissions } from '../tenancy/tenant-management.js'
import type { ManagementScope } from '../tenancy/tenant-management.js'

export async function requireProtectedArchiveAccess(tx: SqlExecutor, scope: ManagementScope | undefined, workspaceIds: readonly string[]) {
  if (!workspaceIds.length) return
  if (scope?.actor.kind === 'user') {
    const permissions = await readTenantPermissions(tx, scope.actor.id, scope.tenantId)
    if (permissions && workspaceIds.every(workspaceId => can(permissions, 'submissions:read_sensitive', { workspaceId }))) return
  }
  if (scope?.actor.kind === 'apiKey' && (await currentTenantPermissions(tx, scope)).has('submissions:read_sensitive')) return
  throw new WfError('auth.forbidden', 'Protected answers require permission for every included workspace')
}
