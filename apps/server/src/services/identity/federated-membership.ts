import { v } from '@oxog/vld'
import { newId, resolveFederatedRoleMapping, WfError } from '@wrongform/kernel'
import type { FederatedRoleMapping, OutboxTransaction, Permission } from '@wrongform/kernel'
import { keepOwner } from '../tenancy/member-routes.js'
import { requireActiveTenant } from '../tenancy/tenant-management.js'
import { requireMemberCapacity } from '../tenancy/tenant-usage.js'

const memberRow = v.strictObject({
  id: v.string(), roleId: v.string(), status: v.enum(['active', 'invited', 'removed']),
  key: v.string(), isSystem: v.boolean(), archived: v.boolean(),
})
const roleRow = v.strictObject({ id: v.string(), key: v.string() })
const workspaceRow = v.strictObject({ workspaceId: v.string() })

function unavailable(): never {
  throw new WfError('auth.forbidden', 'The organization membership is unavailable')
}

async function synchronizeGrants(tx: OutboxTransaction, tenantId: string, userId: string,
  grants: readonly { readonly workspaceId: string; readonly permissions: readonly Permission[] }[]) {
  const desired = grants.filter(grant => grant.permissions.length > 0)
  const workspaceIds = desired.map(grant => grant.workspaceId)
  const current = await tx.query(`SELECT id FROM core.workspaces
    WHERE tenant_id = $1 AND id = ANY($2::text[]) AND archived_at IS NULL FOR SHARE`, [tenantId, workspaceIds])
  if (current.length !== workspaceIds.length) unavailable()
  const changed = await tx.query(`
    UPDATE core.workspace_grants SET revoked_at = statement_timestamp()
    WHERE tenant_id = $1 AND principal_id = $2 AND oidc_managed AND revoked_at IS NULL
      AND NOT (workspace_id = ANY($3::text[])) RETURNING workspace_id AS "workspaceId"
  `, [tenantId, userId, workspaceIds])
  const updated = await tx.query(`
    INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions, oidc_managed)
    SELECT incoming.id, $1, incoming.workspace_id, 'user', $2, incoming.permissions, true
    FROM jsonb_to_recordset($3::text::jsonb) AS incoming(id text, workspace_id text, permissions text[])
    ON CONFLICT (tenant_id, principal_id, workspace_id) WHERE oidc_managed AND revoked_at IS NULL
      DO UPDATE SET permissions = EXCLUDED.permissions WHERE workspace_grants.permissions IS DISTINCT FROM EXCLUDED.permissions
    RETURNING workspace_id AS "workspaceId"
  `, [tenantId, userId, JSON.stringify(desired.map(({ workspaceId, permissions }) => ({
    id: newId('grt'), workspace_id: workspaceId, permissions: [...permissions].sort(),
  })))])
  for (const row of [...changed, ...updated]) {
    const { workspaceId: id } = workspaceRow.parse(row)
    await tx.emit('workspace.grants_changed', { workspaceId: id }, { subject: { type: 'workspace', id } })
  }
}

export async function applyFederatedMembership(tx: OutboxTransaction, tenantId: string, userId: string,
  mapping: FederatedRoleMapping, claims: Readonly<Record<string, unknown>>) {
  const assignment = resolveFederatedRoleMapping(mapping, claims)
  if (!assignment) unavailable()
  await requireActiveTenant(tx, tenantId, true)
  const [present] = await tx.query(`
    SELECT m.id, m.role_id AS "roleId", m.status, r.key, r.is_system AS "isSystem", (r.archived_at IS NOT NULL) AS archived
    FROM core.memberships m JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    WHERE m.tenant_id = $1 AND m.user_id = $2 FOR UPDATE OF m FOR SHARE OF r
  `, [tenantId, userId])
  const membership = present && memberRow.parse(present)
  if (membership && (membership.status !== 'active' || membership.archived)) unavailable()
  if (membership) {
    const [directory] = await tx.query(`
      SELECT id FROM core.scim_users WHERE tenant_id = $1 AND user_id = $2 AND deleted_at IS NULL
    `, [tenantId, userId])
    if (directory || !mapping.syncOnLogin) return { membershipId: membership.id, roleId: membership.roleId }
  }
  const [candidate] = await tx.query('SELECT id, key FROM core.roles WHERE tenant_id = $1 AND key = $2 AND archived_at IS NULL FOR SHARE',
    [tenantId, assignment.roleKey])
  if (!candidate) unavailable()
  const role = roleRow.parse(candidate)
  const id = membership?.id ?? newId('mem')
  if (!membership) {
    await requireMemberCapacity(tx, tenantId, 'reserved')
    await tx.query(`INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, $4, 'active')`,
      [id, tenantId, userId, role.id])
    await tx.emit('member.joined', { userId, roleKey: role.key }, { subject: { type: 'membership', id } })
  } else if (membership.roleId !== role.id) {
    await keepOwner(tx, tenantId, { id, roleId: membership.roleId, status: 'active' }, membership)
    await tx.query('UPDATE core.memberships SET role_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, id, role.id])
    await tx.emit('member.updated', { userId, roleKey: role.key }, { subject: { type: 'membership', id } })
  }
  await synchronizeGrants(tx, tenantId, userId, assignment.workspaceGrants)
  return { membershipId: id, roleId: role.id }
}
