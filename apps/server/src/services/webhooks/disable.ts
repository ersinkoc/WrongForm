import { v } from '@oxog/vld'
import { resolveInstallationPublicUrl, WfError } from '@wrongform/kernel'
import type { EventConsumers, OutboxTransaction, WrongformKernelOptions } from '@wrongform/kernel'

const isOwner = `m.status = 'active' AND m.user_active AND r.key = 'owner' AND r.is_system AND r.archived_at IS NULL`
const ownerId = v.strictObject({ userId: v.string().min(1) })
const recipient = v.strictObject({ email: v.email(), locale: v.string() })

export async function recordWebhookEndpointResult(tx: OutboxTransaction, tenantId: string, id: string, result: 'succeeded' | 'dead') {
  if (result === 'succeeded') {
    await tx.query(`
      UPDATE core.webhooks SET dead_streak = 0 WHERE tenant_id = $1 AND id = $2 AND status = 'active' AND dead_streak > 0
    `, [tenantId, id])
    return
  }
  const [row] = await tx.query(`
    UPDATE core.webhooks SET dead_streak = dead_streak + 1,
      status = CASE WHEN dead_streak = 9 THEN 'disabled' ELSE status END,
      revision = revision + CASE WHEN dead_streak = 9 THEN 1 ELSE 0 END,
      updated_at = CASE WHEN dead_streak = 9 THEN clock_timestamp() ELSE updated_at END
    WHERE tenant_id = $1 AND id = $2 AND status = 'active' RETURNING status
  `, [tenantId, id])
  if (row?.status === 'disabled') await tx.emit('webhook.disabled', { failureStreak: 10 }, { subject: { type: 'webhook', id } })
}

export function registerWebhookOwnerNotices({ consumers, notify, publicUrl }: {
  readonly consumers: EventConsumers
  readonly notify?: NonNullable<WrongformKernelOptions['platformNotify']>
  readonly publicUrl: string
}) {
  const base = new URL(publicUrl)
  const plan = consumers.registerCore('webhook.disabled', 'plan-webhook-owner-notices', async (event, { transaction, auditTransaction }) => {
    if (!event.tenantId || event.subject.type !== 'webhook') return
    const rows = await (auditTransaction ?? transaction).query(`
      SELECT m.user_id AS "userId" FROM core.tenant_member_directory m
      JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
      WHERE m.tenant_id = $1 AND ${isOwner} ORDER BY m.id
    `, [event.tenantId])
    for (const row of rows) await transaction.emit('core.webhook_owner_notice_requested', ownerId.parse(row), { subject: event.subject })
  })
  const send = consumers.registerCore('core.webhook_owner_notice_requested', 'send-webhook-owner-notice', async (event, { transaction, auditTransaction, signal }) => {
    if (!event.tenantId || event.subject.type !== 'webhook') return
    const { userId } = ownerId.parse(event.data)
    const [endpoint] = await transaction.query('SELECT name FROM core.webhooks WHERE tenant_id = $1 AND id = $2 FOR SHARE',
      [event.tenantId, event.subject.id])
    if (!endpoint) return
    const authority = auditTransaction ?? transaction
    const [row] = await authority.query(`
      SELECT m.email, m.locale FROM core.tenant_member_directory m
      JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
      JOIN core.tenants t ON t.id = m.tenant_id AND t.status = 'active'
      WHERE m.tenant_id = $1 AND m.user_id = $2 AND ${isOwner}
    `, [event.tenantId, userId])
    if (!row) return
    if (!notify) throw new WfError('plugin.unavailable', 'Webhook owner email delivery is unavailable')
    const { email, locale } = recipient.parse(row)
    const name = v.string().parse(endpoint.name)
    const origin = await resolveInstallationPublicUrl(authority, base)
    const url = new URL('/admin/settings/webhooks', origin)
    url.searchParams.set('endpoint', event.subject.id)
    signal.throwIfAborted()
    await notify.send({ to: email, locale, template: 'webhook-disabled', data: { name, url: url.href } })
  })
  return { plan, send }
}
