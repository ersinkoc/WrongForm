import { v } from '@oxog/vld'
import { can, WfError } from '@wrongform/kernel'
import type { EventOrigin, OutboxTransaction, Permission, PermissionSet, SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'

export type TenantManagementKernel = Pick<WrongformKernel, 'requests' | 'events'>
export interface ManagementScope extends EventOrigin {
  readonly tenantId: string
  readonly actor: { readonly kind: 'user' | 'apiKey'; readonly id: string }
  readonly permissions: PermissionSet
}
type ManagementOperation<Result> = (tx: OutboxTransaction, scope: ManagementScope, allowed: ReadonlySet<string>,
  authority: SqlExecutor) => Promise<Result>
const permissionRow = v.strictObject({ permissions: v.array(v.string()), scopes: v.array(v.string()).exactOptional() })

export async function requireActiveTenant(sql: SqlExecutor, tenantId: string, write: boolean) {
  const [tenant] = await sql.query(`
    SELECT status FROM core.tenants WHERE id = $1 ${write ? 'FOR NO KEY UPDATE' : 'FOR SHARE'}
  `, [tenantId])
  if (tenant?.status === 'suspended') throw new WfError('tenant.suspended', 'The tenant is suspended')
  if (tenant?.status !== 'active') throw new WfError('tenant.not_found', 'The tenant was not found')
}

export async function currentTenantPermissions(sql: SqlExecutor, scope: ManagementScope): Promise<ReadonlySet<string>> {
  const { actor, tenantId, permissions } = scope
  const [row] = actor.kind === 'user' ? await sql.query(`
    SELECT r.permissions FROM core.memberships m JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.status = 'active' AND r.archived_at IS NULL
    FOR SHARE OF m, r
  `, [tenantId, actor.id]) : await sql.query(`
    SELECT k.scopes, r.permissions
    FROM core.api_keys k JOIN core.memberships m ON m.tenant_id = k.tenant_id AND m.user_id = k.created_by
    JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    WHERE k.tenant_id = $1 AND k.id = $2 AND k.revoked_at IS NULL AND m.status = 'active' AND r.archived_at IS NULL
      AND (k.expires_at IS NULL OR k.expires_at > clock_timestamp()) FOR SHARE OF k, m, r
  `, [tenantId, actor.id])
  if (!row) throw new WfError('auth.forbidden', 'Tenant management permission is required')
  const current = permissionRow.parse(row)
  const scopes = current.scopes && new Set(current.scopes)
  return new Set(current.permissions.filter(name => permissions.tenant.has(name) && (!scopes || scopes.has(name))))
}

async function currentPermissions(sql: SqlExecutor, scope: ManagementScope, permission: Permission): Promise<ReadonlySet<string>> {
  const allowed = await currentTenantPermissions(sql, scope)
  if (!allowed.has(permission)) throw new WfError('auth.forbidden', 'Tenant management permission is required')
  return allowed
}

export function checkDelegation(allowed: ReadonlySet<string>, permissions: readonly string[]) {
  if (permissions.some(permission => !allowed.has(permission))) {
    throw new WfError('auth.forbidden', 'Assigned permissions must be within the actor’s tenant permissions')
  }
}

export function tenantManagement(kernel: TenantManagementKernel, permission: Permission, credential?: 'session',
  content?: Partial<Pick<TenantContentRouter, 'read' | 'write'>>) {
  const outbox = kernel.events.outbox
  if (!outbox) throw new WfError('event.outbox_unavailable', 'Tenant management requires a transactional outbox')

  function requestScope(): ManagementScope {
    const { tenantId, actor, permissions, requestId, now } = kernel.requests.require()
    if (!tenantId || !actor || (actor.kind !== 'user' && actor.kind !== 'apiKey') || !can(permissions, permission)) {
      throw new WfError('auth.forbidden', 'Tenant management permission is required')
    }
    if (credential === 'session' && actor.kind !== 'user') throw new WfError('auth.forbidden', 'A tenant session is required')
    return { tenantId, actor: { kind: actor.kind, id: actor.id }, permissions, requestId, now }
  }

  const operation = <Result>(write: boolean, run: ManagementOperation<Result>) => {
    const scope = requestScope()
    return outbox.transaction(scope, async authority => {
      await requireActiveTenant(authority, scope.tenantId, write)
      const allowed = await currentPermissions(authority, scope, permission)
      const route = write ? content?.write : content?.read
      return route
        ? route(scope.tenantId, authority, tx => run(tx === authority ? authority : outbox.bind(tx, scope), scope, allowed, authority))
        : run(authority, scope, allowed, authority)
    })
  }

  return {
    read: <Result>(run: ManagementOperation<Result>) => operation(false, run),
    mutate: <Result>(run: ManagementOperation<Result>) => operation(true, run),
  }
}

export type TenantManagement = ReturnType<typeof tenantManagement>
