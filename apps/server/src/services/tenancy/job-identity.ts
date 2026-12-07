import { readTenantPermissions, WfError } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor } from '@wrongform/kernel'
import { currentTenantPermissions, requireActiveTenant } from './tenant-management.js'
import type { ManagementScope } from './tenant-management.js'

export async function requireTenantJobIdentity(database: Pick<DatabasePools, 'withPlatform'>, tx: SqlExecutor,
  { tenantId, actor }: Pick<ManagementScope, 'tenantId' | 'actor'>) {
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
}

export async function requireTenantJobPermissions(database: Pick<DatabasePools, 'withPlatform'>, tx: SqlExecutor,
  scope: Omit<ManagementScope, 'permissions'>, keyPermissions: ReadonlySet<string>) {
  const { tenantId, actor } = scope
  await requireTenantJobIdentity(database, tx, scope)
  const permissions = actor.kind === 'user' ? await readTenantPermissions(tx, actor.id, tenantId) : {
    tenant: await currentTenantPermissions(tx, { ...scope, permissions: { tenant: keyPermissions, workspaces: new Map() } }),
    workspaces: new Map(),
  }
  if (!permissions) throw new WfError('auth.forbidden', 'An active tenant membership is required')
  return permissions
}
