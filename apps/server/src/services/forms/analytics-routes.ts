import { v } from '@oxog/vld'
import { analyticsDaySchema, analyticsDeviceSchema, analyticsVersionSchema, can, formAnalyticsFieldsSchema, formAnalyticsFunnelSchema, formAnalyticsTotalsSchema, localeSchema, resolveText, textSchema, WfError } from '@wrongform/kernel'
import type { FormAnalyticsFunnel, SqlExecutor, TenantContentReader } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { withFormReadScope } from './form-access.js'
import { loadForm } from './form-records.js'

const dayMs = 86_400_000
export function defaultAnalyticsPeriod(now: Date) {
  const yesterday = now.getTime() - dayMs
  const day = (time: number) => new Date(time).toISOString().slice(0, 10)
  return { from: day(yesterday - 29 * dayMs), to: day(yesterday) }
}
const versionParameter = v.string().regex(/^[1-9][0-9]{0,9}$/u)
const parameters: readonly HttpParameter[] = [
  { in: 'path', name: 'id', required: true, schema: formIdSchema },
  { in: 'query', name: 'from', required: false, schema: analyticsDaySchema },
  { in: 'query', name: 'to', required: false, schema: analyticsDaySchema },
  { in: 'query', name: 'version', required: false, schema: versionParameter },
]

function reportFilter(url: string, now: Date) {
  const { searchParams } = new URL(url)
  const period = defaultAnalyticsPeriod(now)
  const from = searchParams.get('from')
  const to = searchParams.get('to')
  const version = searchParams.get('version')
  const selected = version === null ? null : analyticsVersionSchema.safeParse(Number(version))
  if (selected && !selected.success) throw new WfError('validation.analytics_version', 'Enter a valid publication number')
  if ((from === null) !== (to === null) || (from !== null && to !== null &&
    (from > to || to > period.to || Date.parse(to) - Date.parse(from) >= 366 * dayMs))) {
    throw new WfError('validation.analytics_period', 'Choose up to 366 completed UTC days')
  }
  return {
    from: from ?? period.from,
    to: to ?? period.to,
    version: selected?.data ?? null,
  }
}

const funnelRow = v.strictObject({
  day: analyticsDaySchema.nullable(), version: analyticsVersionSchema.nullable(),
  device: analyticsDeviceSchema.nullable(), locale: v.string().nullable(),
  ...formAnalyticsTotalsSchema.shape,
})

async function funnelReport(tx: SqlExecutor, tenantId: string, formId: string, filter: ReturnType<typeof reportFilter>, { title, responsesAvailable }: { readonly title: string; readonly responsesAvailable: boolean }) {
  const raw = await tx.query(`
    SELECT d.day::text AS day, v.version, d.device, d.locale,
      COALESCE(sum(d.views), 0)::float8 AS views, COALESCE(sum(d.starts), 0)::float8 AS starts,
      COALESCE(sum(d.submissions), 0)::float8 AS submissions
    FROM plugin_analytics.daily_form d
    JOIN core.form_versions v ON v.tenant_id = d.tenant_id AND v.form_id = d.form_id AND v.id = d.form_version_id
    WHERE d.tenant_id = $1 AND d.form_id = $2 AND d.day BETWEEN $3::date AND $4::date
      AND ($5::integer IS NULL OR v.version = $5)
    GROUP BY GROUPING SETS ((), (d.day), (v.version), (d.device), (d.locale))
    ORDER BY d.day, v.version DESC NULLS LAST, d.device, d.locale
  `, [tenantId, formId, filter.from, filter.to, filter.version])
  const publications = await tx.query(`
    SELECT version FROM core.form_versions WHERE tenant_id = $1 AND form_id = $2 ORDER BY version DESC LIMIT 100
  `, [tenantId, formId])
  let totals = { views: 0, starts: 0, submissions: 0 }
  const days: FormAnalyticsFunnel['days'][number][] = []
  const versions: FormAnalyticsFunnel['versions'][number][] = []
  const devices: FormAnalyticsFunnel['devices'][number][] = []
  const locales: FormAnalyticsFunnel['locales'][number][] = []
  for (const { day, version, device, locale, ...counts } of v.array(funnelRow).parse(raw)) {
    if (day !== null) days.push({ day, ...counts })
    else if (version !== null) versions.push({ version, ...counts })
    else if (device !== null) devices.push({ device, ...counts })
    else if (locale !== null) locales.push({ locale, ...counts })
    else totals = counts
  }
  return formAnalyticsFunnelSchema.parse({
    from: filter.from, to: filter.to, title, responsesAvailable, totals, days, versions, devices, locales,
    availableVersions: publications.map(row => analyticsVersionSchema.parse(row.version)),
  })
}

async function fieldReport(tx: SqlExecutor, tenantId: string, formId: string, locale: string, filter: ReturnType<typeof reportFilter>) {
  const values = [tenantId, formId, filter.from, filter.to, filter.version] as const
  const pages = await tx.query(`
    WITH counts AS (
      SELECT d.page_id AS id, max(v.version) AS version, sum(d.entries)::float8 AS entries, sum(d.exits)::float8 AS exits,
        sum(d.duration_ms)::float8 AS "durationMs", sum(d.abandons)::float8 AS abandons
      FROM plugin_analytics.daily_page d
      JOIN core.form_versions v ON v.tenant_id = d.tenant_id AND v.form_id = d.form_id AND v.id = d.form_version_id
      WHERE d.tenant_id = $1 AND d.form_id = $2 AND d.day BETWEEN $3::date AND $4::date
        AND ($5::integer IS NULL OR v.version = $5) AND d.entries + d.exits + d.abandons > 0
      GROUP BY d.page_id
    )
    SELECT counts.id, entries, exits, "durationMs", abandons, v.schema->'settings'->>'defaultLocale' AS "defaultLocale",
      (SELECT page->'title' FROM jsonb_array_elements(v.schema->'pages') page WHERE page->>'id' = counts.id) AS label
    FROM counts JOIN core.form_versions v ON v.tenant_id = $1 AND v.form_id = $2 AND v.version = counts.version
    ORDER BY entries DESC, id
  `, values)
  const fields = await tx.query(`
    WITH counts AS (
      SELECT d.node_id AS id, max(v.version) AS version, sum(d.focuses)::float8 AS focuses, sum(d.blurs)::float8 AS blurs,
        sum(d.duration_ms)::float8 AS "durationMs", sum(d.abandons)::float8 AS abandons,
        sum(d.error_blurs)::float8 AS "errorBlurs", sum(d.validation_errors)::float8 AS "validationErrors"
      FROM plugin_analytics.daily_field d
      JOIN core.form_versions v ON v.tenant_id = d.tenant_id AND v.form_id = d.form_id AND v.id = d.form_version_id
      WHERE d.tenant_id = $1 AND d.form_id = $2 AND d.day BETWEEN $3::date AND $4::date
        AND ($5::integer IS NULL OR v.version = $5) AND d.focuses + d.blurs + d.validation_errors + d.abandons > 0
      GROUP BY d.node_id
    )
    SELECT counts.id, focuses, blurs, "durationMs", abandons, "errorBlurs", "validationErrors",
      v.schema->'settings'->>'defaultLocale' AS "defaultLocale", v.schema->'nodes'->counts.id->'label' AS label
    FROM counts JOIN core.form_versions v ON v.tenant_id = $1 AND v.form_id = $2 AND v.version = counts.version
    ORDER BY focuses DESC, id
  `, values)
  const language = localeSchema.safeParse(locale).data ?? 'en'
  function localize({ defaultLocale, label, ...metrics }: Readonly<Record<string, unknown>>) {
    const text = textSchema.safeParse(label).data
    const fallback = localeSchema.safeParse(defaultLocale).data ?? 'en'
    return { ...metrics, label: text ? resolveText(text, language, fallback) || null : null }
  }
  return formAnalyticsFieldsSchema.parse({ from: filter.from, to: filter.to, pages: pages.map(localize), fields: fields.map(localize) })
}

export function createFormAnalyticsRoutes(kernel: TenantManagementKernel, content?: Pick<TenantContentReader, 'read'>): readonly HttpRoute[] {
  const read = withFormReadScope(kernel, content)
  const reports = [
    { id: 'getFormAnalyticsFunnel', path: 'funnel', summary: 'Read form interaction and funnel totals',
      schema: formAnalyticsFunnelSchema, report: funnelReport },
    { id: 'getFormAnalyticsFields', path: 'fields', summary: 'Read page and field interaction totals',
      schema: formAnalyticsFieldsSchema, report: (tx: SqlExecutor, id: string, formId: string,
        filter: ReturnType<typeof reportFilter>, scope: { readonly locale: string }) => fieldReport(tx, id, formId, scope.locale, filter) },
  ]
  return reports.map<HttpRoute>(({ id, path, summary, schema, report }) => ({
    path: `/api/v1/forms/{id}/analytics/${path}`, method: 'get', operationId: id, summary, authentication: 'required', parameters,
    responses: { 200: { description: 'Daily form analytics totals', schema } },
    async handler({ request, params }) {
      const formId = formIdSchema.parse(params.id)
      const result = await read(async (tx, scope, authority) => {
        const form = await loadForm(tx, scope, formId, 'analytics:read', false, authority)
        return report(tx, scope.tenantId, formId, reportFilter(request.url, scope.now), {
          title: form.title, locale: scope.locale, responsesAvailable: can(scope.permissions, 'submissions:read', { workspaceId: form.workspaceId }),
        })
      })
      return jsonResponse(result, 200, { 'Cache-Control': 'no-store' })
    },
  }))
}
