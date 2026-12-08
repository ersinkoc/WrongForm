import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { FederatedRoleMapping, SqlExecutor } from '@wrongform/kernel'
import { checkDelegation } from '../tenancy/tenant-management.js'

const organizationControl = new Set(['tenant:manage', 'members:manage', 'roles:manage', 'apikeys:manage'])

export function scimRoleMayBeAssigned(key: string, permissions: readonly string[]) {
  return key !== 'owner' && permissions.every(permission => !organizationControl.has(permission))
}

export async function validateFederatedMapping(tx: SqlExecutor, tenantId: string, allowed: ReadonlySet<string>, mapping: FederatedRoleMapping,
  protocol: 'oidc' | 'saml' | 'scim') {
  const roles = [...new Set([...mapping.rules.map(rule => rule.roleKey), ...(mapping.defaultRoleKey ? [mapping.defaultRoleKey] : [])])]
  const grants = mapping.rules.flatMap(rule => rule.workspaceGrants ?? [])
  const workspaces = [...new Set(grants.map(grant => grant.workspaceId))]
  const localRoles = await tx.query('SELECT key, permissions FROM core.roles WHERE tenant_id = $1 AND key = ANY($2::text[]) AND archived_at IS NULL',
    [tenantId, roles])
  const localWorkspaces = await tx.query('SELECT id FROM core.workspaces WHERE tenant_id = $1 AND id = ANY($2::text[]) AND archived_at IS NULL',
    [tenantId, workspaces])
  if (localRoles.length !== roles.length || localWorkspaces.length !== workspaces.length) {
    throw new WfError(`validation.${protocol}_mapping`, 'Choose active roles and workspaces in this organization')
  }
  const roleRow = v.strictObject({ key: v.string(), permissions: v.array(v.string()) })
  const delegatedRoles = localRoles.map(role => roleRow.parse(role))
  const workspacePermissions = grants.flatMap(grant => grant.permissions)
  if (protocol === 'scim' && (!delegatedRoles.every(role => scimRoleMayBeAssigned(role.key, role.permissions))
    || !scimRoleMayBeAssigned('workspace', workspacePermissions))) {
    throw new WfError('validation.scim_mapping', 'Directory groups cannot delegate organization administration')
  }
  checkDelegation(allowed, [...delegatedRoles.flatMap(role => role.permissions), ...workspacePermissions])
}
