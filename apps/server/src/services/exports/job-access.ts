import { readTenantPermissions, WfError } from '@wrongform/kernel'
import type { DatabasePools, PermissionSet, SqlExecutor } from '@wrongform/kernel'
import { requireFormPermission } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { currentTenantPermissions, requireActiveTenant } from '../tenancy/tenant-management.js'

const exportPermissions = new Set(['submissions:read', 'submissions:export'])

export async function requireExportJobAccess(database: Pick<DatabasePools, 'withPlatform'>, tx: SqlExecutor,
  scope: Omit<FormScope, 'permissions'>, formId: string) {
  const { tenantId, actor } = scope
  await requireActiveTenant(tx, tenantId, false)
  const ownerId = actor.kind === 'user' ? actor.id : (await tx.query(`
    SELECT created_by FROM core.api_keys WHERE tenant_id = $1 AND id = $2 AND revoked_at IS NULL
      AND (expires_at IS NULL OR expires_at > clock_timestamp()) FOR SHARE
  `, [tenantId, actor.id]))[0]?.created_by
  if (typeof ownerId !== 'string' || !await database.withPlatform('identity', async identity => {
    const [active] = await identity.query(`
      SELECT u.id FROM core.users u JOIN core.memberships m ON m.user_id = u.id
      WHERE m.tenant_id = $1 AND u.id = $2 AND u.status = 'active' AND m.status = 'active'
    `, [tenantId, ownerId])
    return active !== undefined
  })) throw new WfError('auth.forbidden', 'An active tenant identity is required')

  const permissions: PermissionSet | null = actor.kind === 'user' ? await readTenantPermissions(tx, actor.id, tenantId) : {
    tenant: await currentTenantPermissions(tx, { ...scope, permissions: { tenant: exportPermissions, workspaces: new Map() } }),
    workspaces: new Map(),
  }
  if (!permissions) throw new WfError('auth.forbidden', 'An active tenant membership is required')
  const formScope = { ...scope, permissions }
  const form = await loadForm(tx, formScope, formId, 'submissions:read', true)
  requireFormPermission(formScope, 'submissions:export', form.workspaceId)
  return { workspaceId: form.workspaceId, slug: form.slug, permissions }
}
