import { v } from '@oxog/vld'
import { can, newId, systemRolePermissions, WfError } from '@wrongform/kernel'
import type { EventOrigin, OutboxTransaction, PermissionSet, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { createRoleSchema, roleIdSchema, roleSchema, rolesPageSchema, updateRoleSchema } from '../../api/schemas/tenant-roles.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { idempotencyKey, replayCreation } from './creation-requests.js'
import { page, pagination, paging } from './pagination.js'
import { checkRevision, etagHeader, ifMatch, revisionColumn, versioned } from './record-revision.js'

const listPath = '/api/v1/roles'
const detailPath = '/api/v1/roles/{id}'
const noStore = { 'Cache-Control': 'no-store' }
const roleColumns = 'id, key, name, permissions, is_system AS "isSystem"'
const roleId: HttpParameter = { in: 'path', name: 'id', required: true, schema: roleIdSchema }
const permissionRow = v.strictObject({ permissions: v.array(v.string()) })

type TenantRoleScope = EventOrigin & {
  readonly tenantId: string
  readonly actor: { readonly kind: 'user' | 'apiKey'; readonly id: string }
  readonly permissions: PermissionSet
}

async function requireActiveTenant(sql: SqlExecutor, tenantId: string, write: boolean) {
  const [tenant] = await sql.query(`
    SELECT status FROM core.tenants WHERE id = $1 ${write ? 'FOR NO KEY UPDATE' : 'FOR SHARE'}
  `, [tenantId])
  if (tenant?.status === 'suspended') throw new WfError('tenant.suspended', 'The tenant is suspended')
  if (tenant?.status !== 'active') throw new WfError('tenant.not_found', 'The tenant was not found')
}

async function writablePermissions(sql: SqlExecutor, scope: TenantRoleScope): Promise<ReadonlySet<string>> {
  const { actor, tenantId, permissions } = scope
  const [row] = actor.kind === 'user' ? await sql.query(`
    SELECT r.permissions FROM core.memberships m JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.status = 'active' AND r.archived_at IS NULL
    FOR SHARE OF m, r
  `, [tenantId, actor.id]) : await sql.query(`
    SELECT scopes AS permissions FROM core.api_keys WHERE tenant_id = $1 AND id = $2 AND revoked_at IS NULL
      AND (expires_at IS NULL OR expires_at > statement_timestamp()) FOR SHARE
  `, [tenantId, actor.id])
  if (!row) throw new WfError('auth.forbidden', 'Role management permission is required')
  const current = permissionRow.parse(row).permissions
  const allowed = new Set(current.filter(permission => permissions.tenant.has(permission)))
  if (!allowed.has('roles:manage')) throw new WfError('auth.forbidden', 'Role management permission is required')
  return allowed
}

function checkDelegation(allowed: ReadonlySet<string>, permissions: readonly string[]) {
  if (permissions.some(permission => !allowed.has(permission))) {
    throw new WfError('auth.forbidden', 'Role permissions must be within the actor’s tenant permissions')
  }
}

async function loadRole(sql: SqlExecutor, tenantId: string, id: string, lock = false) {
  const [row] = await sql.query(`
    SELECT ${roleColumns}, ${revisionColumn} FROM core.roles WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL
    ${lock ? 'FOR UPDATE' : ''}
  `, [tenantId, id])
  return versioned('role', row, value => roleSchema.parse(value))
}

async function editableRole(
  tx: OutboxTransaction, tenantId: string, id: string, request: Request, allowed: ReadonlySet<string>,
) {
  const role = await loadRole(tx, tenantId, id, true)
  checkRevision(request, role.etag)
  if (role.body.isSystem) throw new WfError('conflict.system_role', 'System roles are read-only')
  checkDelegation(allowed, role.body.permissions)
  return role
}

export function createTenantRoleRoutes({ kernel }: { readonly kernel: Pick<WrongformKernel, 'requests' | 'events'> }): readonly HttpRoute[] {
  const outbox = kernel.events.outbox
  if (!outbox) throw new WfError('event.outbox_unavailable', 'Role management requires a transactional outbox')

  function roleScope(): TenantRoleScope {
    const { tenantId, actor, permissions, requestId, now } = kernel.requests.require()
    if (!tenantId || !actor || (actor.kind !== 'user' && actor.kind !== 'apiKey') || !can(permissions, 'roles:manage')) {
      throw new WfError('auth.forbidden', 'Role management permission is required')
    }
    return { tenantId, actor: { kind: actor.kind, id: actor.id }, permissions, requestId, now }
  }

  const mutate = <Result>(run: (tx: OutboxTransaction, scope: TenantRoleScope, allowed: ReadonlySet<string>) => Promise<Result>) => {
    const scope = roleScope()
    return outbox.transaction(scope, async tx => {
      await requireActiveTenant(tx, scope.tenantId, true)
      return run(tx, scope, await writablePermissions(tx, scope))
    })
  }

  return [{
    path: listPath, method: 'get', operationId: 'listTenantRoles', summary: 'List tenant roles',
    authentication: 'required', parameters: paging, responses: { 200: { description: 'Role page', schema: rolesPageSchema } },
    async handler({ request }) {
      const scope = roleScope()
      const { limit, after } = pagination(request, 'roles', roleIdSchema)
      const rows = await outbox.transaction(scope, async tx => {
        await requireActiveTenant(tx, scope.tenantId, false)
        return tx.query(`
          SELECT ${roleColumns} FROM core.roles WHERE tenant_id = $1 AND archived_at IS NULL
            AND ($2::text IS NULL OR id > $2) ORDER BY id LIMIT $3
        `, [scope.tenantId, after, limit + 1])
      })
      return jsonResponse(page('roles', rows.map(row => roleSchema.parse(row)), limit), 200, noStore)
    },
  }, jsonBodyRoute({
    path: listPath, method: 'post', operationId: 'createTenantRole', summary: 'Create a custom role',
    authentication: 'required', parameters: [idempotencyKey], body: createRoleSchema, maxBodyBytes: 4_096,
    responses: { 201: { description: 'Role created', schema: roleSchema } },
  }, async ({ request }, { key, name, permissions }) => {
    const names = [...permissions].sort()
    const result = await mutate(async (tx, { tenantId, actor }, allowed) => {
      checkDelegation(allowed, names)
      if (Object.hasOwn(systemRolePermissions, key)) throw new WfError('conflict.role_key', 'The role key is already reserved')
      return replayCreation(tx, { tenantId, actorId: actor.id, operation: 'role.create' }, request.headers.get('idempotency-key'),
        [key, name, ...names], roleSchema, async () => {
          const id = newId('rol')
          const [row] = await tx.query(`
            INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (tenant_id, key) DO NOTHING RETURNING ${roleColumns}
          `, [id, tenantId, key, name, names])
          if (!row) throw new WfError('conflict.role_key', 'The role key is already reserved')
          await tx.emit('role.created', { key }, { subject: { type: 'role', id } })
          return roleSchema.parse(row)
        })
    })
    return jsonResponse(result, 201, noStore)
  }), {
    path: detailPath, method: 'get', operationId: 'getTenantRole', summary: 'Read a tenant role',
    authentication: 'required', parameters: [roleId], responses: { 200: { description: 'Current role', schema: roleSchema, headers: etagHeader } },
    async handler({ params }) {
      const scope = roleScope()
      const result = await outbox.transaction(scope, async tx => {
        await requireActiveTenant(tx, scope.tenantId, false)
        return loadRole(tx, scope.tenantId, roleIdSchema.parse(params.id))
      })
      return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
    },
  }, jsonBodyRoute({
    path: detailPath, method: 'patch', operationId: 'updateTenantRole', summary: 'Update a custom role',
    authentication: 'required', parameters: [roleId, ifMatch], body: updateRoleSchema, maxBodyBytes: 4_096,
    responses: { 200: { description: 'Current role', schema: roleSchema, headers: etagHeader } },
  }, async ({ params, request }, patch) => {
    const id = roleIdSchema.parse(params.id)
    const result = await mutate(async (tx, { tenantId }, allowed) => {
      const role = await editableRole(tx, tenantId, id, request, allowed)
      const name = patch.name ?? role.body.name
      const before = [...role.body.permissions].sort()
      const names = patch.permissions ? [...patch.permissions].sort() : before
      checkDelegation(allowed, names)
      if (name === role.body.name && JSON.stringify(names) === JSON.stringify(before)) return role
      const [row] = await tx.query(`
        UPDATE core.roles SET name = $3, permissions = $4 WHERE tenant_id = $1 AND id = $2
          RETURNING ${roleColumns}, ${revisionColumn}
      `, [tenantId, id, name, names])
      const updated = versioned('role', row, value => roleSchema.parse(value))
      await tx.emit('role.updated', { key: role.body.key }, { subject: { type: 'role', id } })
      return updated
    })
    return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
  }), {
    path: detailPath, method: 'delete', operationId: 'archiveTenantRole', summary: 'Archive an unused custom role',
    authentication: 'required', parameters: [roleId, ifMatch], responses: { 204: { description: 'Role archived' } },
    async handler({ params, request }) {
      const id = roleIdSchema.parse(params.id)
      await mutate(async (tx, { tenantId }, allowed) => {
        const role = await editableRole(tx, tenantId, id, request, allowed)
        const [blocked] = await tx.query(`
          SELECT 1 FROM core.memberships WHERE tenant_id = $1 AND role_id = $2 AND status IN ('active', 'invited')
          UNION ALL
          SELECT 1 FROM core.workspace_grants WHERE tenant_id = $1 AND principal_type = 'role' AND principal_id = $2
          LIMIT 1
        `, [tenantId, id])
        if (blocked) throw new WfError('conflict.role_in_use', 'The role is still assigned')
        await tx.query('UPDATE core.roles SET archived_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, id])
        await tx.emit('role.deleted', { key: role.body.key }, { subject: { type: 'role', id } })
      })
      return new Response(null, { status: 204, headers: noStore })
    },
  }]
}
