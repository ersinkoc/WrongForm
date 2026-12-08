import { v } from '@oxog/vld'
import { createInvitationToken, invitationDigest, WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SecretKeyRing, SqlExecutor } from '@wrongform/kernel'
import type { invitationSchema } from '../../api/schemas/tenant-invitations.js'
import { releaseScimRoleControl } from '../identity/scim-role-assignment.js'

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

export async function writeMemberInvitation(tx: OutboxTransaction, secretKeys: SecretKeyRing, input: {
  readonly tenantId: string
  readonly id: string
  readonly userId: string
  readonly roleId: string
  readonly roleKey: string
  readonly email: string
  readonly invitedBy: string
}): Promise<v.infer<typeof invitationSchema>> {
  const { tenantId, id, userId, roleId, roleKey, email, invitedBy } = input
  const token = createInvitationToken(tenantId, id)
  const event = await tx.emit('member.invited', { userId, roleKey }, { subject: { type: 'membership', id } })
  const { keyVersion, ciphertext } = secretKeys.encrypt(invitationSecretAddress(tenantId, id, event.id), token)
  const [row] = await tx.query(`
    INSERT INTO core.memberships AS m (id, tenant_id, user_id, role_id, status, invite_token_hash, invited_by, invite_expires_at, invite_delivery)
    VALUES ($1, $2, $3, $4, 'invited', $5, $6, statement_timestamp() + interval '48 hours', $7::jsonb)
    ON CONFLICT (tenant_id, user_id) DO UPDATE SET role_id = EXCLUDED.role_id, status = 'invited',
      invite_token_hash = EXCLUDED.invite_token_hash, invited_by = EXCLUDED.invited_by,
      invite_expires_at = EXCLUDED.invite_expires_at, invite_delivery = EXCLUDED.invite_delivery
    WHERE m.status <> 'active'
    RETURNING invite_expires_at
  `, [id, tenantId, userId, roleId, invitationDigest(token, email), invitedBy,
    { eventId: event.id, keyVersion, ciphertext: Buffer.from(ciphertext).toString('base64url') }])
  if (!row) throw new WfError('conflict.member_active', 'The user is already an active member')
  await releaseScimRoleControl(tx, tenantId, userId)
  return { id, roleId, status: 'invited', expiresAt: v.date().parse(row.invite_expires_at).toISOString() }
}
