import { v } from '@oxog/vld'
import { appendAudit, newId, scimCredentialId, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { requireActiveTenant } from '../tenancy/tenant-management.js'
import { scimPageQuery, scimTotalCount } from './scim-page-query.js'
import { synchronizeScimMembershipRoles } from './scim-role-assignment.js'
import { scimUserId } from './scim-users.js'

export const scimGroupId = v.string().regex(/^scg_[0-9A-HJKMNP-TV-Z]{26}$/u)
const name = v.string().trim().min(1).max(200).regex(/^[^\p{Cc}]+$/u)
const external = v.string().trim().min(1).max(255).regex(/^[^\p{Cc}]+$/u)
const scope = v.strictObject({ tenantId: tenantIdSchema, credentialId: scimCredentialId })
const memberLimit = 2_000
const memberIds = v.array(scimUserId).max(memberLimit).refine(ids => new Set(ids).size === ids.length)
const members = v.strictObject({ operation: v.enum(['add', 'remove', 'replace']), ids: memberIds })
const createInput = v.strictObject({
  displayName: name, externalId: external.exactOptional(), members: memberIds,
})
const changeInput = v.strictObject({
  displayName: name.exactOptional(), externalId: external.nullable().exactOptional(),
  members: v.array(members).max(100).exactOptional(),
})
const group = v.strictObject({
  id: scimGroupId, displayName: name, externalId: external.nullable(), members: memberIds,
  createdAt: v.date(), updatedAt: v.date(),
})
type Scope = v.infer<typeof scope>
type MembershipChange = v.infer<typeof members>

async function assertGroupKeys(tx: SqlExecutor, tenantId: string, id: string, displayName: string, externalId: string | null) {
  const [present] = await tx.query(`
    SELECT id FROM core.scim_groups WHERE tenant_id = $1 AND id <> $2
      AND (display_name = $3::core.citext OR external_id = $4)
  `, [tenantId, id, displayName, externalId])
  if (present) throw new WfError('conflict.scim_group_key', 'The directory group name or external ID is already in use')
}

async function changeGroupMembers(tx: SqlExecutor, tenantId: string, id: string, changes: readonly MembershipChange[]) {
  for (const { operation, ids } of changes) {
    if (operation !== 'add') {
      const match = operation === 'replace' ? 'NOT (directory_user_id = ANY($3::text[]))' : 'directory_user_id = ANY($3::text[])'
      await tx.query(`UPDATE core.scim_group_members SET removed_at = statement_timestamp()
        WHERE tenant_id = $1 AND group_id = $2 AND removed_at IS NULL AND ${match}`, [tenantId, id, ids])
    }
    if (operation !== 'remove' && ids.length > 0) {
      const allowed = await tx.query(`SELECT id FROM core.scim_users
        WHERE tenant_id = $1 AND id = ANY($2::text[]) AND deleted_at IS NULL FOR SHARE`, [tenantId, ids])
      if (allowed.length !== ids.length) throw new WfError('validation.scim_group_member', 'A directory group member is unavailable')
      await tx.query(`
        INSERT INTO core.scim_group_members AS existing (tenant_id, group_id, directory_user_id)
        SELECT $1, $2, incoming.id FROM unnest($3::text[]) AS incoming(id)
        ON CONFLICT (tenant_id, group_id, directory_user_id) DO UPDATE SET removed_at = NULL
        WHERE existing.removed_at IS NOT NULL
      `, [tenantId, id, ids])
    }
  }
  const [active] = await tx.query(`SELECT count(*)::text AS count FROM core.scim_group_members
    WHERE tenant_id = $1 AND group_id = $2 AND removed_at IS NULL`, [tenantId, id])
  if (v.string().regex(/^\d+$/u).transform(Number).parse(active?.count) > memberLimit) {
    throw new WfError('validation.scim_group_size', 'The directory group has too many members')
  }
}

async function audit(tx: SqlExecutor, { tenantId, credentialId }: Scope, id: string, action: string) {
  await appendAudit(tx, {
    tenantId, actor: { type: 'apiKey', id: credentialId }, action, subject: { type: 'scim_group', id }, data: {},
  })
}

const groupColumns = `g.id, g.display_name::text AS "displayName", g.external_id AS "externalId",
  g.created_at AS "createdAt", g.updated_at AS "updatedAt",
  ARRAY(SELECT m.directory_user_id FROM core.scim_group_members m
    JOIN core.scim_users u ON u.tenant_id = m.tenant_id AND u.id = m.directory_user_id AND u.deleted_at IS NULL
    WHERE m.tenant_id = g.tenant_id AND m.group_id = g.id AND m.removed_at IS NULL
    ORDER BY m.directory_user_id) AS members`

export async function readScimGroup(tx: SqlExecutor, tenantId: string, id: string) {
  const [record] = await tx.query(`SELECT ${groupColumns} FROM core.scim_groups g
    WHERE g.tenant_id = $1 AND g.id = $2 AND g.deleted_at IS NULL`, [tenantIdSchema.parse(tenantId), scimGroupId.parse(id)])
  return record ? group.parse(record) : null
}

export async function listScimGroups(tx: SqlExecutor, tenantId: string, input: v.infer<typeof scimPageQuery>) {
  const { startIndex, count, filter } = scimPageQuery.parse(input)
  await requireActiveTenant(tx, tenantIdSchema.parse(tenantId), false)
  const match = "g.tenant_id = $1 AND g.deleted_at IS NULL AND ($2::text IS NULL OR lower(g.display_name::text) = $2)"
  const [total] = await tx.query(`SELECT count(*)::text AS count FROM core.scim_groups g WHERE ${match}`, [tenantId, filter])
  const totalResults = scimTotalCount.parse(total?.count)
  const items = count > 0 && startIndex <= totalResults
    ? v.array(group).parse(await tx.query(`SELECT ${groupColumns} FROM core.scim_groups g WHERE ${match}
        ORDER BY g.id LIMIT $3 OFFSET $4`, [tenantId, filter, count, startIndex - 1]))
    : []
  return { items, totalResults, startIndex }
}

export async function addScimGroup(tx: SqlExecutor, principal: Scope, input: v.infer<typeof createInput>) {
  const { tenantId } = scope.parse(principal)
  const { displayName, externalId = null, members: users } = createInput.parse(input)
  await requireActiveTenant(tx, tenantId, true)
  const [previous] = await tx.query(`SELECT id, deleted_at FROM core.scim_groups
    WHERE tenant_id = $1 AND display_name = $2::core.citext FOR UPDATE`, [tenantId, displayName])
  if (previous && previous.deleted_at === null) throw new WfError('conflict.scim_group_key', 'The directory group name is already in use')
  const id = previous ? scimGroupId.parse(previous.id) : newId('scg')
  await assertGroupKeys(tx, tenantId, id, displayName, externalId)
  if (previous) {
    await tx.query(`UPDATE core.scim_groups SET display_name = $3, external_id = $4,
      deleted_at = NULL, updated_at = statement_timestamp() WHERE tenant_id = $1 AND id = $2`, [tenantId, id, displayName, externalId])
  } else {
    await tx.query(`INSERT INTO core.scim_groups (id,tenant_id,display_name,external_id) VALUES ($1,$2,$3,$4)`, [id, tenantId, displayName, externalId])
  }
  await changeGroupMembers(tx, tenantId, id, [{ operation: 'replace', ids: users }])
  await synchronizeScimMembershipRoles(tx, tenantId, users)
  await audit(tx, principal, id, previous ? 'scim.group_restored' : 'scim.group_created')
  return readScimGroup(tx, tenantId, id)
}

export async function changeScimGroup(tx: SqlExecutor, principal: Scope, rawId: string, input: v.infer<typeof changeInput>, close = false) {
  const { tenantId } = scope.parse(principal)
  const id = scimGroupId.parse(rawId)
  const patch = changeInput.parse(input)
  await requireActiveTenant(tx, tenantId, true)
  const existing = await readScimGroup(tx, tenantId, id)
  if (!existing) return null
  const displayName = patch.displayName ?? existing.displayName
  const externalId = patch.externalId === undefined ? existing.externalId : patch.externalId
  await assertGroupKeys(tx, tenantId, id, displayName, externalId)
  await changeGroupMembers(tx, tenantId, id, close ? [{ operation: 'replace', ids: [] }] : patch.members ?? [])
  await tx.query(`UPDATE core.scim_groups SET display_name = $3, external_id = $4, updated_at = statement_timestamp(),
    deleted_at = CASE WHEN $5::boolean THEN statement_timestamp() ELSE NULL END WHERE tenant_id = $1 AND id = $2`,
  [tenantId, id, displayName, externalId, close])
  const resource = close ? null : await readScimGroup(tx, tenantId, id)
  if (close || patch.members?.length) {
    await synchronizeScimMembershipRoles(tx, tenantId, [...new Set([...existing.members, ...(resource?.members ?? [])])])
  }
  await audit(tx, principal, id, close ? 'scim.group_removed' : 'scim.group_updated')
  return { id, resource }
}
