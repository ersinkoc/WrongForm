import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { FederatedRoleMapping, SqlExecutor } from '@wrongform/kernel'
import { checkDelegation } from '../tenancy/tenant-management.js'

export async function validateFederatedMapping(tx: SqlExecutor, tenantId: string, allowed: ReadonlySet<string>, mapping: FederatedRoleMapping,
  protocol: 'oidc' | 'saml') {
  const roles = [...new Set([...mapping.rules.map(rule => rule.roleKey), ...(mapping.defaultRoleKey ? [mapping.defaultRoleKey] : [])])]
  const grants = mapping.rules.flatMap(rule => rule.workspaceGrants ?? [])
  const workspaces = [...new Set(grants.map(grant => grant.workspaceId))]
  const localRoles = await tx.query('SELECT permissions FROM core.roles WHERE tenant_id = $1 AND key = ANY($2::text[]) AND archived_at IS NULL',
    [tenantId, roles])
  const localWorkspaces = await tx.query('SELECT id FROM core.workspaces WHERE tenant_id = $1 AND id = ANY($2::text[]) AND archived_at IS NULL',
    [tenantId, workspaces])
  if (localRoles.length !== roles.length || localWorkspaces.length !== workspaces.length) {
    throw new WfError(`validation.${protocol}_mapping`, 'Choose active roles and workspaces in this organization')
  }
  checkDelegation(allowed, [...localRoles.flatMap(role => v.array(v.string()).parse(role.permissions)),
    ...grants.flatMap(grant => grant.permissions)])
}
