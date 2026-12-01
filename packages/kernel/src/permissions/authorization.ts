import { createCache } from '@oxog/cachekeeper'
import type { CacheInstance } from '@oxog/cachekeeper'
import { v } from '@oxog/vld'
import type { PermissionSet, RequestContext, RequestContextStore } from '../context/request-context.js'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { WfError } from '../errors.js'
import type { LocalEventNotifications } from '../events/local.js'

const formPermissions = ['forms:read', 'forms:create', 'forms:edit', 'forms:publish', 'forms:delete', 'forms:comment'] as const
export const permissionCatalog = Object.freeze([
  ...formPermissions,
  'blocks:manage', 'links:manage', 'submissions:read', 'submissions:read_sensitive', 'submissions:edit',
  'submissions:comment', 'submissions:delete', 'submissions:export', 'documents:read', 'documents:generate',
  'documents:manage', 'workflows:manage', 'datasets:manage', 'webhooks:manage', 'themes:manage', 'domains:manage',
  'members:manage', 'roles:manage', 'workspaces:manage', 'apikeys:manage', 'plugins:read', 'plugins:manage',
  'tenant:read', 'tenant:manage', 'audit:read', 'ai:use', 'analytics:read', 'analytics:manage', 'gdpr:manage',
] as const)
export type Permission = typeof permissionCatalog[number]

export const systemRolePermissions = Object.freeze({
  owner: permissionCatalog,
  admin: Object.freeze(permissionCatalog.filter(permission => permission !== 'tenant:manage')),
  editor: Object.freeze([...formPermissions, 'blocks:manage', 'links:manage', 'documents:manage', 'workflows:manage',
    'datasets:manage', 'submissions:read', 'ai:use', 'analytics:read'] as const satisfies readonly Permission[]),
  reviewer: Object.freeze(['forms:read', 'submissions:read', 'submissions:edit', 'submissions:comment',
    'documents:read', 'documents:generate', 'analytics:read'] as const satisfies readonly Permission[]),
  viewer: Object.freeze(['forms:read', 'submissions:read', 'analytics:read'] as const satisfies readonly Permission[]),
})

export function can(permissions: PermissionSet, permission: string, scope?: { readonly workspaceId?: string }): boolean {
  const workspaceId = scope?.workspaceId
  return permissions.tenant.has(permission) || (workspaceId !== undefined && permissions.workspaces.get(workspaceId)?.has(permission) === true)
}

const workspaceSchema = v.strictObject({
  id: v.string(), parentId: v.string().nullable(), permissions: v.array(v.string()),
})
const permissionRow = v.strictObject({
  status: v.enum(['active', 'suspended']), permissions: v.array(v.string()), workspaces: v.array(workspaceSchema),
})
type Workspace = v.infer<typeof workspaceSchema>

function inheritWorkspaceGrants(workspaces: readonly Workspace[]): PermissionSet['workspaces'] {
  const children = new Map<string | null, Workspace[]>()
  for (const workspace of workspaces) {
    const siblings = children.get(workspace.parentId)
    if (siblings) siblings.push(workspace)
    else children.set(workspace.parentId, [workspace])
  }
  const grants = new Map<string, ReadonlySet<string>>()
  // Traversing from roots keeps orphaned subtrees and cycles outside the authorization tree.
  const pending = [...children.get(null) ?? []]
  let workspace: Workspace | undefined
  while ((workspace = pending.pop()) !== undefined) {
    const inherited = workspace.parentId === null ? undefined : grants.get(workspace.parentId)
    const permissions = workspace.permissions.length ? new Set([...inherited ?? [], ...workspace.permissions]) : inherited
    if (permissions) grants.set(workspace.id, permissions)
    for (const child of children.get(workspace.id) ?? []) pending.push(child)
  }
  return grants
}

export async function readTenantPermissions(sql: SqlExecutor, userId: string, tenantId: string): Promise<PermissionSet | null> {
  const [row] = await sql.query(`
    WITH member AS (
      SELECT t.status, m.role_id, r.permissions
      FROM core.memberships m
      JOIN core.tenants t ON t.id = m.tenant_id
      JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
      WHERE m.tenant_id = $2 AND m.user_id = $1 AND m.status = 'active'
        AND t.status <> 'deleted' AND r.archived_at IS NULL
    ), workspace_permissions AS (
      SELECT g.workspace_id, array_agg(DISTINCT p.permission) AS permissions
      FROM member m JOIN core.workspace_grants g ON g.tenant_id = $2 AND
        ((g.principal_type = 'user' AND g.principal_id = $1) OR (g.principal_type = 'role' AND g.principal_id = m.role_id))
      CROSS JOIN LATERAL unnest(g.permissions) AS p(permission)
      WHERE m.status = 'active' AND g.revoked_at IS NULL
      GROUP BY g.workspace_id
    )
    SELECT status, permissions,
           CASE WHEN status = 'active' AND EXISTS (SELECT 1 FROM workspace_permissions) THEN COALESCE((
             SELECT jsonb_agg(jsonb_build_object('id', w.id, 'parentId', w.parent_id,
                                                'permissions', COALESCE(p.permissions, ARRAY[]::text[])))
             FROM core.workspaces w LEFT JOIN workspace_permissions p ON p.workspace_id = w.id
             WHERE w.tenant_id = $2 AND w.archived_at IS NULL
           ), '[]'::jsonb) ELSE '[]'::jsonb END AS workspaces
    FROM member
  `, [userId, tenantId])
  if (!row) return null
  const parsed = permissionRow.safeParse(row)
  if (!parsed.success) throw new WfError('db.invalid_permissions', 'Invalid permissions returned from the database')
  const { status, permissions, workspaces } = parsed.data
  if (status === 'suspended') throw new WfError('tenant.suspended', 'The tenant is suspended')
  return { tenant: new Set(permissions), workspaces: inheritWorkspaceGrants(workspaces) }
}

export interface PermissionResolver {
  resolvePermissions(userId: string, tenantId: string): Promise<PermissionSet | null>
  stop(): void
}

export function createPermissionResolver(
  db: Pick<DatabasePools, 'withTenant'>, requests: RequestContextStore, events: Pick<LocalEventNotifications, 'on'>,
): PermissionResolver {
  type CachedReads = CacheInstance<Promise<PermissionSet | null>>
  let caches = new WeakMap<RequestContext, CachedReads>()
  const unsubscribe = [
    'member.invited', 'member.joined', 'member.removed', 'member.updated',
    'role.created', 'role.updated', 'role.deleted',
    'workspace.created', 'workspace.updated', 'workspace.deleted', 'workspace.grants_changed',
    'tenant.updated', 'tenant.suspended',
  ].map(type => events.on(type, () => { caches = new WeakMap() }))

  return {
    async resolvePermissions(userId, tenantId) {
      const read = () => db.withTenant(tenantId, sql => readTenantPermissions(sql, userId, tenantId))
      const root = requests.root()
      if (!root) return read()
      const cache = caches.get(root) ?? createCache<Promise<PermissionSet | null>>({ checkInterval: 0 })
      caches.set(root, cache)
      const key = JSON.stringify([tenantId, userId])
      const existing = cache.get(key)
      if (existing) return existing
      const pending = read()
      cache.set(key, pending)
      try {
        return await pending
      } catch (error) {
        if (cache.get(key) === pending) cache.delete(key)
        throw error
      }
    },
    stop() {
      for (const off of unsubscribe) off()
      caches = new WeakMap()
    },
  }
}
