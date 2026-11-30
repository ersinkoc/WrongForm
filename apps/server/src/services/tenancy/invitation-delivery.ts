import { resolveInstallationPublicUrl, WfError } from '@wrongform/kernel'
import type { EventConsumers, SecretKeyRing, WrongformKernelOptions } from '@wrongform/kernel'
import { deliveryEnvelope, invitationSecretAddress, isInvitationToken, readPendingInvitation } from './invitation-records.js'

export function registerTenantInvitationDelivery({ consumers, notify, publicUrl, secretKeys }: {
  readonly consumers: EventConsumers
  readonly notify?: NonNullable<WrongformKernelOptions['platformNotify']>
  readonly publicUrl: string
  readonly secretKeys: SecretKeyRing
}) {
  const base = URL.parse(publicUrl)
  if (!base || !['https:', 'http:'].includes(base.protocol) || base.username || base.password) {
    throw new WfError('validation.invitation_config', 'Invalid public URL for tenant invitations')
  }

  return consumers.registerCore('member.invited', 'send-invitation', async (event, { transaction, signal }) => {
    const tenantId = event.tenantId
    if (tenantId === null || event.subject.type !== 'membership') return
    const memberId = event.subject.id
    const invite = await readPendingInvitation(transaction, tenantId, memberId)
    if (invite && invite.delivery !== null) {
      const { eventId, ciphertext, keyVersion } = deliveryEnvelope.parse(invite.delivery)
      if (eventId !== event.id) return
      if (invite.tenantStatus === 'suspended') throw new WfError('tenant.suspended', 'The tenant is suspended')
      const token = secretKeys.decrypt(invitationSecretAddress(tenantId, memberId, event.id),
        Buffer.from(ciphertext, 'base64url'), keyVersion)
      if (isInvitationToken(token, invite)) {
        if (!notify) throw new WfError('plugin.unavailable', 'Invitation delivery is not configured')
        const origin = await resolveInstallationPublicUrl(transaction, base)
        const link = new URL('/admin/invitations/accept', origin)
        link.hash = token
        signal.throwIfAborted()
        await notify.send({ to: invite.email, locale: invite.locale, template: 'invite', data: { url: link.href, tenantName: invite.tenantName } })
      }
    }
    await transaction.query(`
      UPDATE core.memberships SET invite_delivery = NULL
      WHERE tenant_id = $1 AND id = $2 AND invite_delivery->>'eventId' = $3
    `, [tenantId, memberId, event.id])
  })
}
