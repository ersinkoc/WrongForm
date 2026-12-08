import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { memberIdSchema, memberSchema, membersPageSchema, updateMemberSchema } from '../../api/schemas/tenant-members.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { releaseScimRoleControl } from '../identity/scim-role-assignment.js'
import { page, pagination, paging } from './pagination.js'
import { checkRevision, etagHeader, ifMatch, revisionColumn, versioned } from './record-revision.js'
import { checkDelegation, tenantManagement } from './tenant-management.js'
import type { TenantManagementKernel } from './tenant-management.js'

const path = '/api/v1/members'
const detail = `${path}/{id}`
const noStore = { 'Cache-Control': 'no-store' }
const memberId: HttpParameter = { in: 'path', name: 'id', required: true, schema: memberIdSchema }
const columns = 'id, user_id AS "userId", email, name, role_id AS "roleId", status, created_at AS "createdAt"'
const memberRow = memberSchema.extend({ createdAt: v.date() })
const roleRow = v.strictObject({ key: v.string(), isSystem: v.boolean(), permissions: v.array(v.string()) })
const grantsRow = v.strictObject({ permissions: v.array(v.string()) })
type Member = v.infer<typeof memberSchema>
type Role = v.infer<typeof roleRow>

function readMember(row: unknown): Member {
  const member = memberRow.parse(row)
  return { ...member, createdAt: member.createdAt.toISOString() }
}

async function loadMember(sql: SqlExecutor, tenantId: string, id: string) {
  const [row] = await sql.query(`SELECT ${columns}, ${revisionColumn} FROM core.tenant_member_directory WHERE tenant_id = $1 AND id = $2`, [tenantId, id])
  return versioned('member', row, readMember, true)
}

export async function checkMemberRole(sql: SqlExecutor, tenantId: string, roleId: string, allowed: ReadonlySet<string>): Promise<Role> {
  const [row] = await sql.query(`
    SELECT key, is_system AS "isSystem", permissions FROM core.roles
    WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL FOR SHARE
  `, [tenantId, roleId])
  if (!row) throw new WfError('role.not_found', 'The role was not found')
  const role = roleRow.parse(row)
  checkDelegation(allowed, role.permissions)
  return role
}

export async function checkMemberGrants(sql: SqlExecutor, tenantId: string, userId: string, roleIds: readonly string[], allowed: ReadonlySet<string>) {
  const rows = await sql.query(`
    SELECT g.permissions FROM core.workspace_grants g
    JOIN core.workspaces w ON w.tenant_id = g.tenant_id AND w.id = g.workspace_id
    WHERE g.tenant_id = $1 AND g.revoked_at IS NULL AND w.archived_at IS NULL
      AND ((g.principal_type = 'user' AND g.principal_id = $2) OR (g.principal_type = 'role' AND g.principal_id = ANY($3::text[])))
  `, [tenantId, userId, roleIds])
  for (const row of rows) checkDelegation(allowed, grantsRow.parse(row).permissions)
}

export async function keepOwner(sql: SqlExecutor, tenantId: string, member: Pick<Member, 'id' | 'status' | 'roleId'>,
  role: Pick<Role, 'key' | 'isSystem'>) {
  if (member.status !== 'active' || role.key !== 'owner' || !role.isSystem) return
  const [other] = await sql.query(`
    SELECT 1 FROM core.memberships WHERE tenant_id = $1 AND role_id = $2 AND status = 'active' AND id <> $3 LIMIT 1
  `, [tenantId, member.roleId, member.id])
  if (!other) throw new WfError('conflict.last_owner', 'The last active tenant owner must remain assigned')
}

export async function revokeMemberAccess(sql: SqlExecutor, tenantId: string, userId: string) {
  await sql.query(`
          UPDATE core.workspace_grants SET revoked_at = statement_timestamp()
          WHERE tenant_id = $1 AND principal_type = 'user' AND principal_id = $2 AND revoked_at IS NULL
        `, [tenantId, userId])
  await sql.query(`
          UPDATE core.api_keys SET revoked_at = statement_timestamp() WHERE tenant_id = $1 AND created_by = $2 AND revoked_at IS NULL
        `, [tenantId, userId])
}

export function createTenantMemberRoutes({ kernel }: { readonly kernel: TenantManagementKernel }): readonly HttpRoute[] {
  const { read, mutate } = tenantManagement(kernel, 'members:manage')

  return [{
    path, method: 'get', operationId: 'listTenantMembers', summary: 'List tenant members',
    authentication: 'required', parameters: paging, responses: { 200: { description: 'Member page', schema: membersPageSchema } },
    async handler({ request }) {
      const { limit, after } = pagination(request, 'members', memberIdSchema)
      const rows = await read((tx, { tenantId }) => tx.query(`
        SELECT ${columns} FROM core.tenant_member_directory
        WHERE tenant_id = $1 AND ($2::text IS NULL OR id > $2) ORDER BY id LIMIT $3
      `, [tenantId, after, limit + 1]))
      return jsonResponse(page('members', rows.map(readMember), limit), 200, noStore)
    },
  }, {
    path: detail, method: 'get', operationId: 'getTenantMember', summary: 'Read a tenant member',
    authentication: 'required', parameters: [memberId], responses: { 200: { description: 'Current member', schema: memberSchema, headers: etagHeader } },
    async handler({ params }) {
      const result = await read((tx, { tenantId }) => loadMember(tx, tenantId, memberIdSchema.parse(params.id)))
      return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
    },
  }, jsonBodyRoute({
    path: detail, method: 'patch', operationId: 'updateTenantMember', summary: 'Change a member’s role',
    authentication: 'required', parameters: [memberId, ifMatch], body: updateMemberSchema, maxBodyBytes: 256,
    responses: { 200: { description: 'Current member', schema: memberSchema, headers: etagHeader } },
  }, async ({ params, request }, { roleId }) => {
    const id = memberIdSchema.parse(params.id)
    const result = await mutate(async (tx, { tenantId }, allowed) => {
      const member = await loadMember(tx, tenantId, id)
      checkRevision(request, member.etag)
      const before = await checkMemberRole(tx, tenantId, member.body.roleId, allowed)
      await checkMemberGrants(tx, tenantId, member.body.userId, [member.body.roleId, roleId], allowed)
      if (roleId === member.body.roleId) return member
      const after = await checkMemberRole(tx, tenantId, roleId, allowed)
      await keepOwner(tx, tenantId, member.body, before)
      await tx.query('UPDATE core.memberships SET role_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, id, roleId])
      await releaseScimRoleControl(tx, tenantId, member.body.userId)
      await tx.emit('member.updated', { userId: member.body.userId, roleKey: after.key }, { subject: { type: 'membership', id } })
      return loadMember(tx, tenantId, id)
    })
    return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
  }), {
    path: detail, method: 'delete', operationId: 'removeTenantMember', summary: 'Remove a member and revoke their tenant access',
    authentication: 'required', parameters: [memberId, ifMatch], responses: { 204: { description: 'Member removed' } },
    async handler({ params, request }) {
      const id = memberIdSchema.parse(params.id)
      await mutate(async (tx, { tenantId }, allowed) => {
        const { body, etag } = await loadMember(tx, tenantId, id)
        checkRevision(request, etag)
        const role = await checkMemberRole(tx, tenantId, body.roleId, allowed)
        await checkMemberGrants(tx, tenantId, body.userId, [body.roleId], allowed)
        await keepOwner(tx, tenantId, body, role)
        await tx.query(`
          UPDATE core.memberships SET status = 'removed', invite_token_hash = NULL, invite_expires_at = NULL, invite_delivery = NULL
          WHERE tenant_id = $1 AND id = $2
        `, [tenantId, id])
        await revokeMemberAccess(tx, tenantId, body.userId)
        await tx.emit('member.removed', { userId: body.userId, roleKey: role.key }, { subject: { type: 'membership', id } })
      })
      return new Response(null, { status: 204, headers: noStore })
    },
  }]
}
