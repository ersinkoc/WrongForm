import { v } from '@oxog/vld'
import { dashboardDefinitionSchema, dashboardIdSchema, dashboardReportRequestedSchema, dashboardReportRequestedType,
  dashboardReportScheduleSchema, resolveInstallationPublicUrl, WfError } from '@wrongform/kernel'
import type { SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import type { AggregatePinKeys } from '../ai/pinned-aggregate.js'
import type { FormEmailSender } from '../notify/form-email-delivery.js'
import type { createFormEmailRenderer } from '../notify/form-email.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { prepareDashboardReportPdf, renderDashboardReportPdf } from './dashboard-report.js'
import { readDashboardReportRecipients } from './dashboard-scheduling.js'

const scheduledDashboard = v.strictObject({
  definition: dashboardDefinitionSchema,
  createdBy: dashboardReportRequestedSchema.shape.userId,
  schedule: dashboardReportScheduleSchema,
})
const memberRow = v.strictObject({ email: v.email(), locale: v.string(), tenantName: v.string() })

const consumerName = 'deliver-dashboard-report'
export const dashboardReportDeliveryConsumer = 'core.' + consumerName

function accessLost(error: unknown) {
  return error instanceof WfError && ['auth.forbidden', 'dashboard.not_found', 'tenant.not_found', 'tenant.suspended'].includes(error.code)
}

export function registerDashboardReportDelivery({ kernel, send, smtpAvailable, render, publicUrl, pinKeys }: {
  readonly kernel: WrongformKernel
  readonly send: FormEmailSender
  readonly smtpAvailable: (authority: SqlExecutor, tenantId: string) => Promise<boolean>
  readonly render: Awaited<ReturnType<typeof createFormEmailRenderer>>
  readonly publicUrl: string
  readonly pinKeys?: AggregatePinKeys
}) {
  const base = new URL(publicUrl)
  return kernel.events.consumers.registerCore(dashboardReportRequestedType, consumerName, async (event, {
    transaction, auditTransaction: authority = transaction, signal, now,
  }) => {
    if (!event.tenantId || event.subject.type !== 'dashboard') return
    const tenantId = event.tenantId
    const dashboardId = dashboardIdSchema.parse(event.subject.id)
    const { userId, dueAt, scheduleRevision } = dashboardReportRequestedSchema.parse(event.data)
    const occurrence = new Date(dueAt)
    if (occurrence > now) return

    async function load(lock: boolean) {
      const analytics = (await effectivePluginInstallations(authority, tenantId)).get('analytics')
      if (!analytics || !kernel.isCurrentPlugin?.('analytics', analytics.candidate)) return
      const [row] = await transaction.query(`
        SELECT definition, created_by AS "createdBy", report_schedule AS schedule
        FROM plugin_analytics.dashboards
        WHERE tenant_id = $1 AND id = $2 AND report_schedule_revision = $3 AND next_report_at > $4
        ${lock ? 'FOR SHARE' : ''}
      `, [tenantId, dashboardId, scheduleRevision, occurrence])
      if (!row) return
      const dashboard = scheduledDashboard.parse(row)
      if (!dashboard.schedule.enabled || !(await readDashboardReportRecipients(
        authority, tenantId, dashboard, dashboard.schedule.recipients, userId,
      )).length) return
      const [member] = await authority.query(`
        SELECT m.email, m.locale, t.name AS "tenantName"
        FROM core.tenant_member_directory m JOIN core.tenants t ON t.id = m.tenant_id AND t.status = 'active'
        WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.status = 'active' AND m.user_active
      `, [tenantId, userId])
      if (member) return { dashboard, member: memberRow.parse(member) }
    }

    let current = await load(false)
    if (!current) return
    let bytes: Uint8Array | undefined
    try {
      if (current.dashboard.schedule.format === 'pdf') {
        if (!await smtpAvailable(authority, tenantId)) throw new WfError('plugin.unavailable', 'Report SMTP is unavailable')
        const request = { tenantId, dashboardId, userId, requestId: event.correlationId, now: occurrence, signal }
        const prepared = await prepareDashboardReportPdf(kernel, transaction, authority, request, pinKeys)
        bytes = await renderDashboardReportPdf(kernel, prepared, signal)
        current = await load(true)
        if (!current) return
        const fresh = await prepareDashboardReportPdf(kernel, transaction, authority, request, pinKeys)
        if (fresh.input.html !== prepared.input.html || fresh.provider !== prepared.provider) {
          throw new WfError('dashboard.report_changed', 'The authorized dashboard content changed during rendering')
        }
        current = await load(true)
        if (!current) return
      } else {
        current = await load(true)
        if (!current) return
      }
    } catch (error) {
      if (accessLost(error)) return
      throw error
    }

    const { dashboard, member: { email, locale, tenantName } } = current
    const origin = await resolveInstallationPublicUrl(authority, base)
    const url = new URL(`/admin/dashboards/${encodeURIComponent(dashboardId)}`, origin)
    url.searchParams.set('organization', tenantId)
    const content = render({ template: 'dashboard-report', formTitle: dashboard.definition.name, brand: { name: tenantName },
      locale, inboxUrl: url.href })
    signal.throwIfAborted()
    await send({ transaction: authority, tenantId, signal }, { to: email, locale, template: 'dashboard-report', data: {}, content,
      ...(bytes && { preparedPdf: { filename: 'dashboard-report-' + dueAt.slice(0, 10) + '.pdf', bytes } }),
    })
  })
}
