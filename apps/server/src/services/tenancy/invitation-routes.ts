import { v } from '@oxog/vld'
import { newId, readInvitationToken, WfError } from '@wrongform/kernel'
import type { SecretKeyRing } from '@wrongform/kernel'
import { createInvitationSchema, invitationSchema } from '../../api/schemas/tenant-invitations.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { idempotencyKey, replayCreation } from './creation-requests.js'
import { isInvitationToken, readPendingInvitation, writeMemberInvitation } from './invitation-records.js'
import { checkMemberGrants, checkMemberRole } from './member-routes.js'
import { tenantManagement } from './tenant-management.js'
import type { TenantManagementKernel } from './tenant-management.js'
import { requireMemberCapacity } from './tenant-usage.js'

const noStore = { 'Cache-Control': 'no-store' }
const existingMember = v.strictObject({ id: v.string(), role_id: v.string(), status: v.enum(['active', 'invited', 'removed']) })

function invalidInvitation(): WfError {
  return new WfError('invitation.not_found', 'The invitation is invalid or expired')
}

export function createTenantInvitationRoutes({ kernel, secretKeys, deliveryAvailable = true }: {
  readonly kernel: TenantManagementKernel
  readonly secretKeys: SecretKeyRing
  readonly deliveryAvailable?: boolean | (() => Promise<boolean>)
}): readonly HttpRoute[] {
  const outbox = kernel.events.outbox
  if (!outbox) throw new WfError('event.outbox_unavailable', 'Tenant invitations require a transactional outbox')
  const { mutate } = tenantManagement(kernel, 'members:manage')

  const accept = async (token: string, requestId: string): Promise<Response> => {
    const target = readInvitationToken(token)
    if (!target) throw invalidInvitation()
    const { tenantId, memberId } = target
    await outbox.transaction({ tenantId, requestId, now: kernel.requests.require().now, actor: { kind: 'system' } }, async tx => {
      await tx.query('SELECT id FROM core.tenants WHERE id = $1 FOR NO KEY UPDATE', [tenantId])
      const invite = await readPendingInvitation(tx, tenantId, memberId)
      if (!invite || !isInvitationToken(token, invite)) throw invalidInvitation()
      if (invite.tenantStatus === 'suspended') throw new WfError('tenant.suspended', 'The tenant is suspended')
      await requireMemberCapacity(tx, tenantId, 'active')
      const [updated] = await tx.query(`
        UPDATE core.memberships SET status = 'active', invite_token_hash = NULL, invite_expires_at = NULL, invite_delivery = NULL
        WHERE tenant_id = $1 AND id = $2 AND status = 'invited' AND invite_token_hash = $3 AND invite_expires_at > statement_timestamp()
        RETURNING id
      `, [tenantId, memberId, invite.tokenHash])
      if (!updated) throw invalidInvitation()
      await tx.emit('member.joined', { userId: invite.userId, roleKey: invite.roleKey }, { subject: { type: 'membership', id: memberId } })
    })
    return new Response(null, { status: 204, headers: noStore })
  }

  const acceptance: Pick<HttpRoute, 'method' | 'rateLimit' | 'responses'> = {
    method: 'post',
    rateLimit: ({ clientIp }) => ({ namespace: 'invitation-ip', subject: clientIp ?? 'unavailable', limit: 50, windowMs: 900_000 }),
    responses: { 204: { description: 'Invitation accepted' }, 404: { description: 'Invalid or expired invitation' } },
  }

  return [jsonBodyRoute({
    path: '/api/v1/members', method: 'post', operationId: 'inviteTenantMember', summary: 'Invite a member by email',
    authentication: 'required', body: createInvitationSchema, maxBodyBytes: 1_024, parameters: [idempotencyKey],
    responses: { 201: { description: 'Member invited', schema: invitationSchema }, 503: { description: 'Invitation delivery is unavailable' } },
  }, async ({ request }, { email, roleId }) => {
    const canDeliver = typeof deliveryAvailable === 'function' ? await deliveryAvailable() : deliveryAvailable
    const result = await mutate(async (tx, { tenantId, actor }, allowed) => {
      const role = await checkMemberRole(tx, tenantId, roleId, allowed)
      return replayCreation(tx, { tenantId, actorId: actor.id, operation: 'invitation.create' }, request.headers.get('idempotency-key'),
        [email, roleId], invitationSchema, async () => {
          if (!canDeliver) throw new WfError('plugin.unavailable', 'Invitation delivery is not configured')
          const [account] = await tx.query('SELECT core.resolve_invitee($1, $2, $3, $4, $5) AS id', [tenantId, actor.kind, actor.id, email, newId('usr')])
          if (typeof account?.id !== 'string') throw new WfError('conflict.invitee_unavailable', 'The invitee cannot be added')
          const userId = account.id
          const [current] = await tx.query(`
            SELECT id, role_id, status FROM core.memberships WHERE tenant_id = $1 AND user_id = $2 FOR UPDATE
          `, [tenantId, userId])
          const member = current ? existingMember.parse(current) : null
          if (member?.status === 'active') throw new WfError('conflict.member_active', 'The user is already an active member')
          if (member?.status === 'invited') await checkMemberRole(tx, tenantId, member.role_id, allowed)
          await checkMemberGrants(tx, tenantId, userId, member?.status === 'invited' ? [member.role_id, roleId] : [roleId], allowed)
          const id = member?.id ?? newId('mem')
          await requireMemberCapacity(tx, tenantId, 'reserved', id)
          return writeMemberInvitation(tx, secretKeys, { tenantId, id, userId, roleId, roleKey: role.key, email, invitedBy: actor.id })
        })
    })
    return jsonResponse(result, 201, noStore)
  }), {
    ...acceptance,
    path: '/api/v1/invitations/{token}/accept', operationId: 'acceptTenantInvitation', summary: 'Accept a tenant invitation',
    parameters: [{ name: 'token', in: 'path', required: true, schema: v.string() }],
    handler: ({ params, requestId }) => accept(params.token ?? '', requestId),
  }, {
    ...acceptance,
    path: '/api/v1/invitations/accept', operationId: 'acceptTenantInvitationWithProof',
    summary: 'Accept a tenant invitation with a Bearer credential',
    handler({ request, requestId }) {
      const proof = /^Bearer ([^\s,]+)$/iu.exec(request.headers.get('authorization') ?? '')?.[1]
      return accept(proof ?? '', requestId)
    },
  }]
}
