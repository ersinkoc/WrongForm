import { v } from '@oxog/vld'
import { newId, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'

export const scimRestrictedPermissions = ['tenant:manage', 'members:manage', 'roles:manage', 'apikeys:manage'] as const
const restricted = new Set<string>(scimRestrictedPermissions)

export function scimRoleMayBeAssigned(key: string, permissions: readonly string[]) {
  return key !== 'owner' && permissions.every(permission => !restricted.has(permission))
}

export async function scimViewerRole(tx: SqlExecutor, tenantId: string) {
  const [role] = await tx.query(`
    SELECT id FROM core.roles WHERE tenant_id = $1 AND key = 'viewer' AND is_system AND archived_at IS NULL FOR SHARE
  `, [tenantId])
  if (typeof role?.id !== 'string') throw new WfError('conflict.scim_role', 'The organization viewer role is unavailable')
  return role.id
}

export async function releaseScimRoleControl(tx: SqlExecutor, tenantId: string, userId: string) {
  await tx.query(`UPDATE core.scim_users SET directory_manages_role = false
    WHERE tenant_id = $1 AND user_id = $2 AND directory_manages_role`, [tenantId, userId])
  await tx.query(`UPDATE core.workspace_grants SET revoked_at = statement_timestamp()
    WHERE tenant_id = $1 AND principal_id = $2 AND scim_managed AND revoked_at IS NULL`, [tenantId, userId])
}

const missingGrant = v.strictObject({ userId: v.string(), workspaceId: v.string(), permissions: v.array(v.string()) })

const scope = `s.tenant_id = $1 AND s.deleted_at IS NULL AND s.directory_manages_role
  AND m.status = 'active' AND ($2::text[] IS NULL OR s.id = ANY($2::text[]))
  AND NOT EXISTS (SELECT 1 FROM core.roles existing_role
    WHERE existing_role.tenant_id = m.tenant_id AND existing_role.id = m.role_id AND existing_role.key = 'owner')`

export async function synchronizeScimMembershipRoles(tx: SqlExecutor, tenantId: string, directoryUserIds?: readonly string[]) {
  if (directoryUserIds?.length === 0) return
  const filter = [tenantId, directoryUserIds ?? null] as const
  const [affected] = await tx.query(`
    SELECT 1 FROM core.scim_users s JOIN core.memberships m ON m.tenant_id = s.tenant_id AND m.user_id = s.user_id
    WHERE ${scope} LIMIT 1
  `, filter)
  if (!affected) return
  const viewer = await scimViewerRole(tx, tenantId)
  const missing = await tx.query(`
    WITH assignments AS MATERIALIZED (
      SELECT m.id, m.user_id, COALESCE(r.id, $3) AS role_id, CASE WHEN r.id IS NOT NULL THEN matched.grants END AS grants
      FROM core.scim_users s JOIN core.memberships m ON m.tenant_id = s.tenant_id AND m.user_id = s.user_id
      LEFT JOIN core.scim_role_mappings mapping ON mapping.tenant_id = s.tenant_id
      LEFT JOIN LATERAL (
        SELECT rule.value->>'roleKey' AS role_key, rule.value->'workspaceGrants' AS grants
        FROM jsonb_array_elements(mapping.rules) WITH ORDINALITY AS rule(value, priority)
        JOIN core.scim_group_members link ON link.tenant_id = s.tenant_id AND link.directory_user_id = s.id
          AND link.group_id = rule.value->>'equals' AND link.removed_at IS NULL
        JOIN core.scim_groups g ON g.tenant_id = link.tenant_id AND g.id = link.group_id AND g.deleted_at IS NULL
        ORDER BY rule.priority LIMIT 1
      ) matched ON true
      LEFT JOIN core.roles r ON r.tenant_id = s.tenant_id AND r.key = matched.role_key AND r.key <> 'owner'
        AND r.archived_at IS NULL AND NOT (r.permissions && $4::text[])
      WHERE ${scope}
    ), desired AS MATERIALIZED (
      SELECT a.user_id, w.id AS workspace_id, ARRAY(SELECT p FROM unnest(g.permissions) p ORDER BY p) AS permissions
      FROM assignments a
      CROSS JOIN LATERAL jsonb_to_recordset(a.grants) AS g("workspaceId" text, permissions text[])
      JOIN core.workspaces w ON w.tenant_id = $1 AND w.id = g."workspaceId" AND w.archived_at IS NULL
      WHERE cardinality(g.permissions) > 0 AND NOT (g.permissions && $4::text[])
    ), roles_updated AS (
      UPDATE core.memberships m SET role_id = a.role_id
      FROM assignments a WHERE m.tenant_id = $1 AND m.id = a.id AND m.role_id <> a.role_id
    ), retired AS (
      UPDATE core.workspace_grants g SET revoked_at = statement_timestamp()
      FROM assignments a WHERE g.tenant_id = $1 AND g.principal_id = a.user_id AND g.scim_managed AND g.revoked_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM desired d WHERE d.user_id = g.principal_id AND d.workspace_id = g.workspace_id)
    ), refreshed AS (
      UPDATE core.workspace_grants g SET permissions = d.permissions
      FROM desired d WHERE g.tenant_id = $1 AND g.principal_id = d.user_id AND g.workspace_id = d.workspace_id
        AND g.scim_managed AND g.revoked_at IS NULL AND g.permissions IS DISTINCT FROM d.permissions
    )
    SELECT d.user_id AS "userId", d.workspace_id AS "workspaceId", d.permissions FROM desired d
    WHERE NOT EXISTS (SELECT 1 FROM core.workspace_grants g WHERE g.tenant_id = $1 AND g.principal_id = d.user_id
      AND g.workspace_id = d.workspace_id AND g.scim_managed AND g.revoked_at IS NULL)
  `, [...filter, viewer, scimRestrictedPermissions])
  if (missing.length === 0) return
  const grants = missing.map(row => ({ id: newId('grt'), ...missingGrant.parse(row) }))
  await tx.query(`
    INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions, scim_managed)
    SELECT g.id, $1, g."workspaceId", 'user', g."userId", g.permissions, true
    FROM jsonb_to_recordset($2::text::jsonb) AS g(id text, "workspaceId" text, "userId" text, permissions text[])
  `, [tenantId, JSON.stringify(grants)])
}
