import { v } from '@oxog/vld'
import { newId, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, EventOrigin, Outbox, SecretKeyRing, SqlExecutor } from '@wrongform/kernel'
import type { createTenantSchema } from '../../api/schemas/platform-tenancy.js'
import { invitationSchema } from '../../api/schemas/tenant-invitations.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { idempotencyKey, replayCreation } from './creation-requests.js'
import { writeMemberInvitation } from './invitation-records.js'
import { noStore, platformPath } from './platform-records.js'
import { requireMemberCapacity } from './tenant-usage.js'

export type PlatformOrigin = Omit<EventOrigin, 'tenantId' | 'actor'> & {
  readonly actor: { readonly kind: 'user'; readonly id: string }
}

export interface OwnerInvitationDelivery {
  readonly secretKeys: SecretKeyRing
  readonly ready: () => boolean | Promise<boolean>
}

export async function availableOwnerInvitationKeys(delivery: OwnerInvitationDelivery | undefined) {
  return delivery && await delivery.ready() ? delivery.secretKeys : undefined
}

function requireOwnerInvitationKeys(keys: SecretKeyRing | undefined): SecretKeyRing {
  if (!keys) throw new WfError('plugin.unavailable', 'Owner invitations require email delivery and sign-in links')
  return keys
}

export async function resolveInitialOwner(sql: SqlExecutor, input: v.infer<typeof createTenantSchema>, keys?: SecretKeyRing) {
  if ('ownerUserId' in input) {
    const [owner] = await sql.query("SELECT id FROM core.users WHERE id = $1 AND status = 'active' FOR SHARE", [input.ownerUserId])
    if (!owner) throw new WfError('user.not_found', 'An active owner was not found')
    return { userId: input.ownerUserId }
  }
  const secretKeys = requireOwnerInvitationKeys(keys)
  const email = input.ownerEmail
  await sql.query(`
    INSERT INTO core.users (id, email, name) VALUES ($1, $2::text, split_part($2::text, '@', 1)) ON CONFLICT (email) DO NOTHING
  `, [newId('usr'), email])
  const [owner] = await sql.query(`
    SELECT id FROM core.users WHERE email OPERATOR(core.=) $1::core.citext AND status = 'active' FOR SHARE
  `, [email])
  if (typeof owner?.id !== 'string') throw new WfError('conflict.invitee_unavailable', 'The invited owner cannot be added')
  return { userId: owner.id, invitation: { email, secretKeys } }
}

const tenantParameter: HttpParameter = { in: 'path', name: 'id', required: true, schema: tenantIdSchema }
const statusSchema = v.strictObject({ pending: v.boolean() })
const pendingOwnerSchema = v.strictObject({ id: v.string(), userId: v.string(), roleId: v.string(), email: v.string() })

async function readInitialOwnerInvitation(sql: SqlExecutor, tenantId: string) {
  const rows = await sql.query(`
    SELECT m.id, m.user_id AS "userId", m.role_id AS "roleId", u.email::text AS email
    FROM core.memberships m
    JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    JOIN core.users u ON u.id = m.user_id
    WHERE m.tenant_id = $1 AND r.key = 'owner' AND r.is_system AND r.archived_at IS NULL AND u.status = 'active'
      AND m.status = 'invited' AND m.invite_token_hash IS NOT NULL AND m.invite_expires_at IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM core.memberships live
        WHERE live.tenant_id = $1 AND live.role_id = r.id AND live.status = 'active'
      )
    LIMIT 2
  `, [tenantId])
  const [owner] = rows
  return rows.length === 1 ? pendingOwnerSchema.parse(owner) : null
}

export function createInitialOwnerRoutes(database: Pick<DatabasePools, 'withPlatform'>, outbox: Outbox, origin: () => PlatformOrigin,
  delivery?: OwnerInvitationDelivery): readonly HttpRoute[] {
  const path: HttpRoute['path'] = `${platformPath}/tenants/{id}/owner-invitation`
  return [{
    method: 'get', path, operationId: 'getInitialOwnerInvitation', summary: 'Read the initial owner invitation status',
    authentication: 'platform', parameters: [tenantParameter],
    responses: { 200: { description: 'Invitation status', schema: statusSchema } },
    async handler({ params }) {
      const id = tenantIdSchema.parse(params.id)
      const result = await database.withPlatform('tenancy', async sql => {
        const [tenant] = await sql.query("SELECT id FROM core.tenants WHERE id = $1 AND status <> 'deleted'", [id])
        if (!tenant) throw new WfError('tenant.not_found', 'The tenant was not found')
        return { pending: await readInitialOwnerInvitation(sql, id) !== null }
      })
      return jsonResponse(result, 200, noStore)
    },
  }, {
    method: 'post', path, operationId: 'resendInitialOwnerInvitation', summary: 'Resend the initial owner invitation',
    authentication: 'platform', parameters: [tenantParameter, idempotencyKey],
    responses: {
      201: { description: 'Invitation queued', schema: invitationSchema }, 409: { description: 'No pending initial owner' },
      503: { description: 'Owner invitation delivery is unavailable' },
    },
    async handler({ params, request }) {
      const tenantId = tenantIdSchema.parse(params.id)
      const scope = origin()
      const availableKeys = await availableOwnerInvitationKeys(delivery)
      const result = await database.withPlatform('tenancy', sql => replayCreation(
        sql, { actorId: scope.actor.id, operation: 'owner.invitation.resend' }, request.headers.get('idempotency-key'),
        [tenantId], invitationSchema, async () => {
          const [tenant] = await sql.query("SELECT status FROM core.tenants WHERE id = $1 AND status <> 'deleted' FOR NO KEY UPDATE", [tenantId])
          if (!tenant) throw new WfError('tenant.not_found', 'The tenant was not found')
          if (tenant.status === 'suspended') throw new WfError('tenant.suspended', 'The tenant is suspended')
          const owner = await readInitialOwnerInvitation(sql, tenantId)
          if (!owner) throw new WfError('conflict.owner_invitation_closed', 'There is no pending initial owner invitation')
          const keys = requireOwnerInvitationKeys(availableKeys)
          await requireMemberCapacity(sql, tenantId, 'reserved', owner.id)
          return writeMemberInvitation(outbox.bind(sql, { ...scope, tenantId }), keys, {
            ...owner, tenantId, roleKey: 'owner', invitedBy: scope.actor.id,
          })
        },
      ))
      return jsonResponse(result, 201, noStore)
    },
  }]
}
