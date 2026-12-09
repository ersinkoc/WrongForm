import { v } from '@oxog/vld'
import { can, newId, readTenantPermissions, resolveInstallationPublicUrl, WfError } from '@wrongform/kernel'
import type { EventConsumers, SecretKeyRing, SqlExecutor } from '@wrongform/kernel'
import type { FormEmailSender } from './form-email-delivery.js'
import type { createFormEmailRenderer } from './form-email.js'
import { loadSubmissionNotification, notificationAnswers } from './notification-source.js'

const requested = 'core.notify_team_requested'
const completed = 'core.notify_team_completed'
const recipientDetails = { email: v.email(), locale: v.string().min(1).max(64) }
const member = v.strictObject({ ...recipientDetails, userId: v.string() })
const recipient = v.strictObject({ ...recipientDetails, userId: v.string().exactOptional() })
const request = v.strictObject({
  deliveryId: v.string().regex(/^ntf_[0-9A-HJKMNP-TV-Z]{26}$/u),
  ciphertext: v.string().max(4096).regex(/^[A-Za-z0-9_-]+$/u),
  keyVersion: v.number().int().positive(),
})
type Recipient = v.infer<typeof recipient>
type RecipientSelector = { readonly userId: string } | { readonly roleKey: string } | { readonly email: string }
const addressFor = (tenantId: string, submissionId: string, deliveryId: string) => ({
  tenantId, owner: 'core', name: `form-team/${submissionId}/${deliveryId}`,
})

async function teamRecipients(tx: SqlExecutor, tenantId: string, source: readonly RecipientSelector[], locale: string) {
  const people = source.flatMap(item => 'userId' in item ? [item.userId] : [])
  const roles = source.flatMap(item => 'roleKey' in item ? [item.roleKey] : [])
  const addresses = new Map<string, Recipient>(source.flatMap(item => 'email' in item
    ? [[item.email.toLowerCase(), { email: item.email, locale }] as const] : []))
  if (people.length || roles.length) {
    const members = await tx.query(`
      SELECT m.user_id AS "userId", m.email, m.locale FROM core.tenant_member_directory m
      JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id AND r.archived_at IS NULL
      WHERE m.tenant_id = $1 AND m.status = 'active' AND m.user_active
        AND (m.user_id = ANY($2::text[]) OR r.key = ANY($3::text[]))
      ORDER BY m.user_id
    `, [tenantId, people, roles])
    for (const candidate of members) {
      const { data } = member.safeParse(candidate)
      if (data) addresses.set(data.email.toLowerCase(), data)
    }
  }
  return addresses.values()
}

async function activeMemberEmail(tx: SqlExecutor, tenantId: string, userId: string, workspaceId: string) {
  const permissions = await readTenantPermissions(tx, userId, tenantId)
  if (!permissions || !can(permissions, 'submissions:read', { workspaceId })) return
  const [current] = await tx.query(`
    SELECT email FROM core.tenant_member_directory
    WHERE tenant_id = $1 AND user_id = $2 AND status = 'active' AND user_active
  `, [tenantId, userId])
  return v.email().safeParse(current?.email).data
}

export function registerTeamNotificationDelivery({ consumers, secretKeys, render, send, publicUrl }: {
  readonly consumers: EventConsumers
  readonly secretKeys: SecretKeyRing
  readonly render: Awaited<ReturnType<typeof createFormEmailRenderer>>
  readonly send: FormEmailSender
  readonly publicUrl: string
}) {
  const origin = new URL(publicUrl)
  const plan = consumers.registerCore('submission.created', 'queue-team-notifications', async (event, { transaction, signal, auditTransaction: authority = transaction }) => {
    if (!event.tenantId || event.subject.type !== 'submission') return
    const stored = await loadSubmissionNotification(transaction, event.tenantId, event.subject.id, event.data, authority)
    const settings = stored?.schema.settings.notifications?.team
    if (!stored || !settings?.recipients.length) return
    if (stored.tenantStatus !== 'active') throw new WfError('tenant.suspended', 'The tenant is suspended')
    const recipients = await teamRecipients(authority, event.tenantId, settings.recipients, stored.schema.settings.defaultLocale)
    for (const target of recipients) {
      signal.throwIfAborted()
      const deliveryId = newId('ntf')
      const { ciphertext, keyVersion } = secretKeys.encrypt(addressFor(event.tenantId, event.subject.id, deliveryId), JSON.stringify(target))
      await transaction.emit(requested, { deliveryId, ciphertext: Buffer.from(ciphertext).toString('base64url'), keyVersion }, { subject: event.subject })
    }
  })

  const deliver = consumers.registerCore(requested, 'send-team-notification', async (event, { transaction, signal, auditTransaction: authority = transaction }) => {
    const { tenantId, subject, causationId } = event
    if (!tenantId || subject.type !== 'submission' || !causationId) return
    const { deliveryId, ciphertext, keyVersion } = request.parse(event.data)
    const [parent] = await transaction.query(`
      SELECT payload->'data' AS input FROM core.outbox
      WHERE tenant_id = $1 AND id = $2 AND type = 'submission.created' AND payload->'subject'->>'id' = $3
    `, [tenantId, causationId, subject.id])
    const stored = parent && await loadSubmissionNotification(transaction, tenantId, subject.id, parent.input, authority)
    const settings = stored?.schema.settings.notifications?.team
    async function record(outcome: 'sent' | 'skipped') {
      await transaction.emit(completed, { deliveryId, outcome }, { subject })
    }
    if (!stored || !settings) { await record('skipped'); return }
    if (stored.tenantStatus !== 'active') throw new WfError('tenant.suspended', 'The tenant is suspended')
    const raw = secretKeys.decrypt(addressFor(tenantId, subject.id, deliveryId), Buffer.from(ciphertext, 'base64url'), keyVersion)
    const target = recipient.parse(JSON.parse(raw))
    if (target.userId) {
      const current = await activeMemberEmail(authority, tenantId, target.userId, stored.workspaceId)
      if (current?.toLowerCase() !== target.email.toLowerCase()) { await record('skipped'); return }
    }
    const base = await resolveInstallationPublicUrl(authority, origin)
    const inboxUrl = new URL(`/admin/forms/${encodeURIComponent(stored.formId)}/submissions`, base).href
    const { locale } = target
    const answers = target.userId && settings.includeAnswers ? notificationAnswers(stored.schema, stored.values, locale) : []
    const content = render({
      template: 'form-team', formTitle: stored.formTitle, number: stored.number, locale, inboxUrl, brand: stored.brand, answers,
    })
    signal.throwIfAborted()
    await send({ transaction: authority, tenantId, signal }, { template: 'form-team', locale, to: target.email, data: {}, content })
    await record('sent')
  })

  return { plan, deliver }
}
