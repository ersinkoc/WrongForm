import { can, readTenantPermissions, WfError } from '@wrongform/kernel'
import type { DatabasePools, OutboxTransaction, Permission, SqlExecutor, TenantContentReader, TenantContentRouter } from '@wrongform/kernel'
import { currentTenantPermissions, requireActiveTenant } from '../tenancy/tenant-management.js'
import type { ManagementScope, TenantManagementKernel } from '../tenancy/tenant-management.js'

export interface FormScope extends ManagementScope {
  readonly locale: string
}

export async function readFormData<Value>(database: Pick<DatabasePools, 'withTenantReplica'> | undefined, primary: SqlExecutor,
  tenantId: string, run: (sql: SqlExecutor) => Promise<Value>): Promise<Value> {
  const replica = await database?.withTenantReplica?.(tenantId, run, { primary, requireCurrent: true })
  return replica ? replica.value : run(primary)
}

export function withFormScope(kernel: TenantManagementKernel, router?: Partial<Pick<TenantContentRouter, 'write'>>) {
  const outbox = kernel.events.outbox
  if (!outbox) throw new WfError('event.outbox_unavailable', 'Forms require a transactional outbox')
  return <Result>(run: (tx: OutboxTransaction, scope: FormScope, authority: SqlExecutor) => Promise<Result>) => {
    const { tenantId, actor, requestId, now, locale, permissions } = kernel.requests.require()
    if (!tenantId || !actor || (actor.kind !== 'user' && actor.kind !== 'apiKey')) {
      throw new WfError('auth.forbidden', 'An active tenant identity is required')
    }
    const origin: FormScope = { tenantId, actor: { kind: actor.kind, id: actor.id }, requestId, now, locale, permissions }
    return outbox.transaction(origin, async tx => {
      await requireActiveTenant(tx, tenantId, false)
      const current = actor.kind === 'user'
        ? await readTenantPermissions(tx, actor.id, tenantId)
        : { tenant: await currentTenantPermissions(tx, origin), workspaces: new Map() }
      if (!current) throw new WfError('auth.forbidden', 'An active tenant membership is required')
      const scope = { ...origin, permissions: current }
      return router?.write
        ? router.write(tenantId, tx, content => run(content === tx ? tx : outbox.bind(content, origin), scope, tx))
        : run(tx, scope, tx)
    })
  }
}

export function withFormReadScope(kernel: TenantManagementKernel, reader?: Pick<TenantContentReader, 'read'>) {
  const withScope = withFormScope(kernel)
  return <Result>(run: (tx: SqlExecutor, scope: FormScope, authority: SqlExecutor) => Promise<Result>) =>
    withScope((primary, scope) => reader ? reader.read(scope.tenantId, primary, tx => run(tx, scope, primary)) : run(primary, scope, primary))
}

export function requireFormPermission(scope: FormScope, permission: Permission, workspaceId: string): void {
  if (!can(scope.permissions, permission, { workspaceId })) {
    throw new WfError('auth.forbidden', 'Permission is required in this workspace')
  }
}

export function allowedFormWorkspaces(scope: FormScope, permission: Permission): string[] | null {
  if (can(scope.permissions, permission)) return null
  const allowed = [...scope.permissions.workspaces].filter(([, grants]) => grants.has(permission)).map(([id]) => id)
  if (!allowed.length) throw new WfError('auth.forbidden', 'Permission is required in a workspace')
  return allowed
}

export async function requireFormWorkspace(tx: SqlExecutor, scope: FormScope, permission: Permission, workspaceId: string, lock = false): Promise<void> {
  requireFormPermission(scope, permission, workspaceId)
  const [workspace] = await tx.query(
    `SELECT id FROM core.workspaces WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL ${lock ? 'FOR SHARE' : ''}`,
    [scope.tenantId, workspaceId],
  )
  if (!workspace) throw new WfError('workspace.not_found', 'The workspace was not found')
}
