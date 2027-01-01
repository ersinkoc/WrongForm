import { dashboardIdSchema, localeSchema, maxEmailPdfBytes, readTenantPermissions, WfError } from '@wrongform/kernel'
import type { DashboardWidgetResult, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import type { AggregatePinKeys } from '../ai/pinned-aggregate.js'
import { isDocumentPdf } from '../documents/pdf-bytes.js'
import { resolveDocumentProvider } from '../documents/render-jobs.js'
import { requireActiveTenant } from '../tenancy/tenant-management.js'
import { buildDashboardReportPrintInput } from './dashboard-report-print.js'
import { readDashboardForMember, readDashboardWidget } from './dashboard-routes.js'
import type { FormScope } from './form-access.js'

interface DashboardReportRequest {
  readonly tenantId: string
  readonly dashboardId: string
  readonly userId: string
  readonly requestId: string
  readonly now: Date
  readonly signal: AbortSignal
}

export async function prepareDashboardReportPdf(kernel: WrongformKernel, tx: SqlExecutor, authority: SqlExecutor,
  request: DashboardReportRequest, pinKeys?: AggregatePinKeys) {
  const { tenantId, userId, requestId, now, signal } = request
  signal.throwIfAborted()
  await requireActiveTenant(authority, tenantId, false)
  const [member] = await authority.query(`SELECT locale FROM core.tenant_member_directory
    WHERE tenant_id = $1 AND user_id = $2 AND status = 'active' AND user_active`, [tenantId, userId])
  const permissions = member && await readTenantPermissions(authority, userId, tenantId)
  if (!permissions) throw new WfError('auth.forbidden', 'An active recipient membership is required')
  const locale = localeSchema.safeParse(member.locale)
  const scope: FormScope = { tenantId, actor: { kind: 'user', id: userId }, locale: locale.success ? locale.data : 'en', permissions, requestId, now }
  const dashboard = await readDashboardForMember(tx, authority, scope, dashboardIdSchema.parse(request.dashboardId))
  const provider = await resolveDocumentProvider(authority, kernel, tenantId)
  if (!provider) throw new WfError('plugin.unavailable', 'PDF generation is unavailable')

  const widgets = await kernel.requests.run(scope, async () => {
    const results: (DashboardWidgetResult | null)[] = []
    const layout = dashboard.definition.layout.toSorted((left, right) => left.y - right.y || left.x - right.x)
    for (const { widgetId } of layout) {
      try {
        results.push(await readDashboardWidget(kernel, tx, authority, scope, dashboard, widgetId, signal, pinKeys, true))
      } catch (error) {
        if (!(error instanceof WfError && error.code === 'dashboard.widget.not_found')) throw error
        results.push(null)
      }
    }
    return results
  })
  signal.throwIfAborted()
  return { scope, provider, input: buildDashboardReportPrintInput(dashboard.definition.name, now, scope.locale, widgets) }
}

export async function renderDashboardReportPdf(kernel: Pick<WrongformKernel, 'requests'>,
  prepared: Awaited<ReturnType<typeof prepareDashboardReportPdf>>, signal: AbortSignal) {
  const { scope, provider, input } = prepared
  signal.throwIfAborted()
  const bytes = await kernel.requests.run(scope, () => provider.render(input, provider.configSchema.parse({}), signal))
  signal.throwIfAborted()
  if (!isDocumentPdf(bytes) || bytes.byteLength > maxEmailPdfBytes) {
    throw new WfError('dashboard.report_invalid_pdf', 'The dashboard PDF is invalid or too large to email')
  }
  return bytes
}
