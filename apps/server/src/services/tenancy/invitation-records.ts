import { v } from '@oxog/vld'
import { invitationDigest, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { storedLimits } from './platform-records.js'

const invitationState = v.strictObject({
  userId: v.string(), email: v.string(), locale: v.string(), roleKey: v.string(),
  tenantName: v.string(), tenantStatus: v.enum(['active', 'suspended']), tokenHash: v.string(), delivery: v.unknown(),
})
export const deliveryEnvelope = v.strictObject({ eventId: v.string(), keyVersion: v.number().int().positive(), ciphertext: v.string() })

export async function readPendingInvitation(sql: SqlExecutor, tenantId: string, memberId: string) {
  const [row] = await sql.query(`
    SELECT m.user_id AS "userId", d.email, d.locale, r.key AS "roleKey", t.name AS "tenantName",
           t.status AS "tenantStatus", m.invite_token_hash AS "tokenHash", m.invite_delivery AS delivery
    FROM core.memberships m
    JOIN core.tenant_member_directory d ON d.tenant_id = m.tenant_id AND d.id = m.id
    JOIN core.tenants t ON t.id = m.tenant_id
    JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    WHERE m.tenant_id = $1 AND m.id = $2 AND m.status = 'invited' AND m.invite_token_hash IS NOT NULL
      AND m.invite_expires_at > statement_timestamp() AND t.status IN ('active', 'suspended')
      AND r.archived_at IS NULL AND d.user_active
  `, [tenantId, memberId])
  return row ? invitationState.parse(row) : null
}

export function isInvitationToken(token: string, invite: Pick<v.infer<typeof invitationState>, 'email' | 'tokenHash'>) {
  return invitationDigest(token, invite.email) === invite.tokenHash
}

export function invitationSecretAddress(tenantId: string, id: string, eventId: string) {
  return { tenantId, owner: 'core-invitations', name: `${id}:${eventId}` }
}

export async function requireMemberCapacity(sql: SqlExecutor, tenantId: string, replacedInvite?: string) {
  const [plan] = await sql.query(`SELECT p.limits FROM core.plans p JOIN core.tenants t ON t.plan_id = p.id WHERE t.id = $1`, [tenantId])
  if (!plan) throw new WfError('tenant.not_found', 'The tenant was not found')
  const { members } = storedLimits.parse(plan.limits)
  if (members === undefined || members === null) return
  const [usage] = await sql.query(`
    SELECT count(*)::text AS used FROM core.memberships
    WHERE tenant_id = $1 AND (status = 'active' OR ($2::text IS NOT NULL AND id <> $2
      AND status = 'invited' AND invite_expires_at > statement_timestamp()))
  `, [tenantId, replacedInvite ?? null])
  if (BigInt(v.string().regex(/^\d+$/u).parse(usage?.used)) >= BigInt(members)) {
    throw new WfError('quota.members', 'The tenant has no member seat available')
  }
}
