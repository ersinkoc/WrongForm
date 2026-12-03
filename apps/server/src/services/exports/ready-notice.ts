import { v } from '@oxog/vld'
import { resolveInstallationPublicUrl, WfError } from '@wrongform/kernel'
import type { DatabasePools, EventConsumers } from '@wrongform/kernel'
import type { createFormEmailRenderer } from '../notify/form-email.js'
import type { FormEmailSender } from '../notify/form-email-delivery.js'
import { exportIdSchema } from './export-query.js'
import { requireExportJobAccess } from './job-access.js'

const recipient = v.strictObject({ userId: v.string(), email: v.email(), locale: v.string(),
  formId: v.string(), formTitle: v.string(), tenantName: v.string() })

export function registerResponseExportNotice({ consumers, database, send, render, publicUrl }: {
  readonly consumers: EventConsumers
  readonly database: Pick<DatabasePools, 'withPlatform'>
  readonly send: FormEmailSender
  readonly render: Awaited<ReturnType<typeof createFormEmailRenderer>>
  readonly publicUrl: string
}) {
  const base = new URL(publicUrl)
  return consumers.registerCore('export.completed', 'notify-export-ready', async (event, { transaction, signal, now }) => {
    if (!event.tenantId || event.subject.type !== 'export') return
    const tenantId = event.tenantId
    const id = exportIdSchema.parse(event.subject.id)
    const [row] = await transaction.query(`
      SELECT e.requested_by AS "userId", m.email, m.locale, f.id AS "formId", f.title AS "formTitle", t.name AS "tenantName"
      FROM core.exports e
      JOIN core.tenant_member_directory m ON m.tenant_id = e.tenant_id AND m.user_id = e.requested_by AND m.status = 'active'
      JOIN core.forms f ON f.tenant_id = e.tenant_id AND f.id = e.form_id AND f.deleted_at IS NULL
      JOIN core.tenants t ON t.id = e.tenant_id AND t.status = 'active'
      JOIN core.files file ON file.tenant_id = e.tenant_id AND file.id = e.file_id AND file.status = 'clean'
        AND file.owner_type = 'export' AND file.owner_id = e.id AND file.expires_at > $3
      WHERE e.tenant_id = $1 AND e.id = $2 AND e.requested_by_kind = 'user' AND e.status = 'ready'
    `, [tenantId, id, now])
    if (!row) return
    const { userId, email, locale, formId, formTitle, tenantName } = recipient.parse(row)
    const scope = { tenantId, actor: { kind: 'user', id: userId } as const, locale, requestId: event.correlationId, now }
    try { await requireExportJobAccess(database, transaction, scope, formId) } catch (error) {
      if (error instanceof WfError && ['auth.forbidden', 'forms.not_found', 'tenant.suspended', 'tenant.not_found'].includes(error.code)) return
      throw error
    }
    const origin = await resolveInstallationPublicUrl(transaction, base)
    const inbox = new URL(`/admin/forms/${encodeURIComponent(formId)}/submissions`, origin)
    inbox.searchParams.set('export', id)
    const content = render({ template: 'export-ready', formTitle, brand: { name: tenantName }, locale, inboxUrl: inbox.href })
    signal.throwIfAborted()
    try { await send({ transaction, tenantId, signal }, { to: email, locale, template: 'export-ready', data: {}, content }) } catch (error) {
      if (!(error instanceof WfError) || error.code !== 'plugin.unavailable') throw error
    }
  })
}
