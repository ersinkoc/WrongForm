import { v } from '@oxog/vld'
import { appendAudit, newId, scimCredentialId, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { keepOwner, revokeMemberAccess } from '../tenancy/member-routes.js'
import { requireActiveTenant } from '../tenancy/tenant-management.js'
import { requireMemberCapacity } from '../tenancy/tenant-usage.js'
import { ownsVerifiedEmailDomain } from './federated-account.js'
import { scimRoleMayBeAssigned, scimViewerRole, synchronizeScimMembershipRoles } from './scim-role-assignment.js'
import { scimPageQuery, scimTotalCount } from './scim-page-query.js'

export const scimUserId = v.string().regex(/^scu_[0-9A-HJKMNP-TV-Z]{26}$/u)
const accountId = v.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u)
const name = v.string().trim().min(1).max(200).regex(/^[^\p{Cc}]+$/u)
const external = v.string().trim().min(1).max(255).regex(/^[^\p{Cc}]+$/u)
const email = v.string().trim().toLowerCase().max(254).email()
const scopeSchema = v.strictObject({ tenantId: tenantIdSchema, credentialId: scimCredentialId })
const addInput = v.strictObject({ userName: email, active: v.boolean(),
  displayName: name.exactOptional(), externalId: external.exactOptional() })
const patchInput = v.strictObject({
  active: v.boolean().exactOptional(), displayName: name.nullable().exactOptional(), externalId: external.nullable().exactOptional(),
})
const item = v.strictObject({
  id: scimUserId, userName: email, displayName: name.nullable(), externalId: external.nullable(),
  active: v.boolean(), createdAt: v.date(), updatedAt: v.date(),
})
const managedRow = item.extend({
  userId: accountId, membershipId: v.string(), status: v.enum(['active', 'removed', 'invited']),
  directoryManagesRole: v.boolean(), roleArchived: v.boolean(), roleId: v.string(), key: v.string(), isSystem: v.boolean(),
  permissions: v.array(v.string()), deletedAt: v.date().nullable(),
})
const columns = `s.id, s.user_name::text AS "userName", s.display_name AS "displayName", s.external_id AS "externalId",
  (m.status = 'active' AND r.archived_at IS NULL) AS active, s.created_at AS "createdAt", s.updated_at AS "updatedAt"`
const membership = `FROM core.scim_users s JOIN core.memberships m ON m.tenant_id = s.tenant_id AND m.user_id = s.user_id
  JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id`
const selectManaged = `SELECT ${columns}, s.user_id AS "userId", m.id AS "membershipId", m.status, m.role_id AS "roleId",
  r.key, r.is_system AS "isSystem", r.permissions, s.directory_manages_role AS "directoryManagesRole",
  (r.archived_at IS NOT NULL) AS "roleArchived", s.deleted_at AS "deletedAt" ${membership}`

type Scope = v.infer<typeof scopeSchema>

async function requireVerifiedDomain(tx: SqlExecutor, tenantId: string, userName: string) {
  if (!await ownsVerifiedEmailDomain(tx, tenantId, userName)) throw new WfError('auth.forbidden', 'The directory email domain is unavailable')
}

async function audit(tx: SqlExecutor, { tenantId, credentialId }: Scope, id: string, action: string) {
  await appendAudit(tx, {
    tenantId, actor: { type: 'apiKey', id: credentialId }, action, subject: { type: 'scim_user', id }, data: {},
  })
}

export async function readScimUser(tx: SqlExecutor, tenantId: string, id: string) {
  const [record] = await tx.query(`SELECT ${columns} ${membership}
    WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL`, [tenantId, scimUserId.parse(id)])
  return record ? item.parse(record) : null
}

export async function listScimUsers(tx: SqlExecutor, tenantId: string, input: v.infer<typeof scimPageQuery>) {
  const { startIndex, count, filter } = scimPageQuery.parse(input)
  await requireActiveTenant(tx, tenantIdSchema.parse(tenantId), false)
  const match = "s.tenant_id = $1 AND s.deleted_at IS NULL AND ($2::text IS NULL OR s.user_name = $2::core.citext)"
  const [total] = await tx.query(`SELECT count(*)::text AS count ${membership} WHERE ${match}`, [tenantId, filter])
  const totalResults = scimTotalCount.parse(total?.count)
  const items = count > 0 && startIndex <= totalResults
    ? v.array(item).parse(await tx.query(`SELECT ${columns} ${membership} WHERE ${match}
        ORDER BY s.id LIMIT $3 OFFSET $4`, [tenantId, filter, count, startIndex - 1]))
    : []
  return { items, totalResults, startIndex }
}

async function checkExternalId(tx: SqlExecutor, tenantId: string, externalId: string | null, id: string) {
  if (externalId === null) return
  const [used] = await tx.query(`SELECT id FROM core.scim_users WHERE tenant_id = $1 AND external_id = $2 AND id <> $3`,
    [tenantId, externalId, id])
  if (used) throw new WfError('conflict.scim_external_id', 'The directory external ID is already in use')
}

async function changeAccess(tx: SqlExecutor, tenantId: string, row: v.infer<typeof managedRow>, active: boolean) {
  const [account] = await tx.query(`SELECT status, is_platform_admin AS "platformAdministrator"
    FROM core.users WHERE id = $1 FOR SHARE`, [row.userId])
  if (!account || account.platformAdministrator !== false || (active && account.status !== 'active')) {
    throw new WfError('auth.forbidden', 'The directory account is unavailable')
  }
  if (active && !row.active) {
    if (row.status === 'invited') throw new WfError('conflict.scim_membership', 'The organization membership has a pending invitation')
    await requireVerifiedDomain(tx, tenantId, row.userName)
    await requireMemberCapacity(tx, tenantId, 'reserved', row.membershipId)
    const restrictedReactivation = row.status === 'removed' && !scimRoleMayBeAssigned(row.key, row.permissions)
    const roleId = row.directoryManagesRole || row.roleArchived || restrictedReactivation ? await scimViewerRole(tx, tenantId) : row.roleId
    await tx.query(`UPDATE core.memberships SET status = 'active', role_id = $3,
      invite_token_hash = NULL, invite_expires_at = NULL, invite_delivery = NULL
      WHERE tenant_id = $1 AND id = $2`, [tenantId, row.membershipId, roleId])
  }
  if (!active) {
    if (row.status !== 'removed') {
      await keepOwner(tx, tenantId, { id: row.membershipId, roleId: row.roleId, status: row.status }, row)
      await tx.query(`UPDATE core.memberships SET status = 'removed', invite_token_hash = NULL,
        invite_expires_at = NULL, invite_delivery = NULL WHERE tenant_id = $1 AND id = $2`, [tenantId, row.membershipId])
    }
    await revokeMemberAccess(tx, tenantId, row.userId)
    await tx.query(`UPDATE core.sessions SET revoked_at = statement_timestamp()
      WHERE active_tenant_id = $1 AND user_id = $2 AND revoked_at IS NULL`, [tenantId, row.userId])
  }
}

export async function addScimUser(tx: SqlExecutor, scope: Scope, input: v.infer<typeof addInput>) {
  const { tenantId } = scopeSchema.parse(scope)
  const { userName, displayName = null, externalId = null, active } = addInput.parse(input)
  await requireActiveTenant(tx, tenantId, true)
  await requireVerifiedDomain(tx, tenantId, userName)
  const [previous] = await tx.query(`${selectManaged} WHERE s.tenant_id = $1 AND s.user_name = $2 FOR UPDATE OF s, m`, [tenantId, userName])
  if (previous) {
    const row = managedRow.parse(previous)
    if (!row.deletedAt) throw new WfError('conflict.scim_user_name', 'The directory user name is already in use')
    await checkExternalId(tx, tenantId, externalId, row.id)
    await changeAccess(tx, tenantId, row, active)
    await tx.query(`UPDATE core.scim_users SET deleted_at = NULL, display_name = $3, external_id = $4, updated_at = statement_timestamp()
      WHERE tenant_id = $1 AND id = $2`, [tenantId, row.id, displayName, externalId])
    if (active) await synchronizeScimMembershipRoles(tx, tenantId, [row.id])
    await audit(tx, scope, row.id, 'scim.user_restored')
    return readScimUser(tx, tenantId, row.id)
  }
  const id = newId('scu')
  await checkExternalId(tx, tenantId, externalId, id)
  const [created] = await tx.query(`INSERT INTO core.users (id,email,name) VALUES ($1,$2,$3)
    ON CONFLICT (email) DO NOTHING RETURNING id`, [newId('usr'), userName, (displayName ?? userName).slice(0, 120)])
  const account = created ?? (await tx.query(`SELECT id FROM core.users WHERE email = $1 AND status = 'active'
    AND NOT is_platform_admin FOR UPDATE`, [userName]))[0]
  if (!account) throw new WfError('auth.forbidden', 'The directory account is unavailable')
  const userId = accountId.parse(account.id)
  const [existing] = await tx.query(`SELECT id FROM core.memberships WHERE tenant_id = $1 AND user_id = $2 FOR UPDATE`, [tenantId, userId])
  if (existing) throw new WfError('conflict.scim_membership', 'The organization membership is already managed')
  if (active) await requireMemberCapacity(tx, tenantId, 'reserved')
  const roleId = await scimViewerRole(tx, tenantId)
  await tx.query(`INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,$5)`,
    [newId('mem'), tenantId, userId, roleId, active ? 'active' : 'removed'])
  await tx.query(`INSERT INTO core.scim_users (id,tenant_id,user_id,user_name,display_name,external_id) VALUES ($1,$2,$3,$4,$5,$6)`,
    [id, tenantId, userId, userName, displayName, externalId])
  await audit(tx, scope, id, 'scim.user_created')
  return readScimUser(tx, tenantId, id)
}

export async function changeScimUser(tx: SqlExecutor, scope: Scope, rawId: string, input: v.infer<typeof patchInput>, close = false) {
  const { tenantId } = scopeSchema.parse(scope)
  const id = scimUserId.parse(rawId)
  const patch = patchInput.parse(input)
  await requireActiveTenant(tx, tenantId, true)
  const [current] = await tx.query(`${selectManaged} WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL FOR UPDATE OF s, m`,
    [tenantId, id])
  if (!current) return null
  const row = managedRow.parse(current)
  const active = close ? false : patch.active
  const displayName = patch.displayName === undefined ? row.displayName : patch.displayName
  const externalId = patch.externalId === undefined ? row.externalId : patch.externalId
  await checkExternalId(tx, tenantId, externalId, id)
  if (active !== undefined) await changeAccess(tx, tenantId, row, active)
  if (close) await tx.query(`UPDATE core.scim_group_members SET removed_at = statement_timestamp()
    WHERE tenant_id = $1 AND directory_user_id = $2 AND removed_at IS NULL`, [tenantId, id])

  await tx.query(`UPDATE core.scim_users SET display_name = $3, external_id = $4, updated_at = statement_timestamp(),
    deleted_at = CASE WHEN $5::boolean THEN statement_timestamp() ELSE NULL END WHERE tenant_id = $1 AND id = $2`,
  [tenantId, id, displayName, externalId, close])
  if (patch.active && !close) await synchronizeScimMembershipRoles(tx, tenantId, [id])
  await audit(tx, scope, id, close ? 'scim.user_removed' : 'scim.user_updated')
  return { id, resource: close ? null : await readScimUser(tx, tenantId, id) }
}
