import { newId, systemRolePermissions, WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor } from '@wrongform/kernel'
import { createRoleSchema, roleIdSchema, roleSchema, rolesPageSchema, updateRoleSchema } from '../../api/schemas/tenant-roles.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { idempotencyKey, replayCreation } from './creation-requests.js'
import { page, pagination, paging } from './pagination.js'
import { scimRoleMayBeAssigned } from '../identity/scim-role-assignment.js'
import { checkRevision, etagHeader, ifMatch, revisionColumn, versioned } from './record-revision.js'
import { checkDelegation, tenantManagement } from './tenant-management.js'
import type { TenantManagementKernel } from './tenant-management.js'

const listPath = '/api/v1/roles'
const detailPath = '/api/v1/roles/{id}'
const noStore = { 'Cache-Control': 'no-store' }
const roleColumns = 'id, key, name, permissions, is_system AS "isSystem"'
const roleId: HttpParameter = { in: 'path', name: 'id', required: true, schema: roleIdSchema }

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

export function createTenantRoleRoutes({ kernel }: { readonly kernel: TenantManagementKernel }): readonly HttpRoute[] {
  const { read, mutate } = tenantManagement(kernel, 'roles:manage')

  return [{
    path: listPath, method: 'get', operationId: 'listTenantRoles', summary: 'List tenant roles',
    authentication: 'required', parameters: paging, responses: { 200: { description: 'Role page', schema: rolesPageSchema } },
    async handler({ request }) {
      const { limit, after } = pagination(request, 'roles', roleIdSchema)
      const rows = await read((tx, { tenantId }) => tx.query(`
          SELECT ${roleColumns} FROM core.roles WHERE tenant_id = $1 AND archived_at IS NULL
            AND ($2::text IS NULL OR id > $2) ORDER BY id LIMIT $3
      `, [tenantId, after, limit + 1]))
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
      const result = await read((tx, { tenantId }) => loadRole(tx, tenantId, roleIdSchema.parse(params.id)))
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
      if (!scimRoleMayBeAssigned(role.body.key, names)) {
        const [assigned] = await tx.query(`
          SELECT 1 FROM core.memberships m JOIN core.scim_users s ON s.tenant_id = m.tenant_id AND s.user_id = m.user_id
          WHERE m.tenant_id = $1 AND m.role_id = $2 AND m.status = 'active'
            AND s.directory_manages_role AND s.deleted_at IS NULL LIMIT 1
        `, [tenantId, id])
        if (assigned) throw new WfError('conflict.scim_role', 'A directory-managed role cannot grant organization administration')
      }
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
          SELECT 1 FROM core.workspace_grants WHERE tenant_id = $1 AND principal_type = 'role' AND principal_id = $2 AND revoked_at IS NULL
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
