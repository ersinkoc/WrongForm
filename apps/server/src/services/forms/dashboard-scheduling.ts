import { v } from '@oxog/vld'
import { dashboardIdSchema, dashboardReportRequestedSchema, dashboardReportRecipientIdSchema, dashboardReportRecipientKindSchema, dashboardReportRecipientsSchema,
  dashboardReportScheduleSchema, dashboardReportScheduleStateSchema, WfError } from '@wrongform/kernel'
import type { CronScheduleClock, Dashboard, DashboardReportSchedule, SqlExecutor, TenantContentRouter } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { memberSearchSchema } from '../submissions/assignees.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { checkRevision, etagHeader, ifMatch, recordTag } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import type { ManagementScope, TenantManagementKernel } from '../tenancy/tenant-management.js'

const path = '/api/v1/dashboards/{id}/schedule'
const dashboardId: HttpParameter = { name: 'id', in: 'path', required: true, schema: dashboardIdSchema }
const columns = 'report_schedule AS schedule, report_schedule_revision::text AS revision, next_report_at AS "nextAt"'
const stateRow = v.strictObject({
  schedule: dashboardReportScheduleSchema.nullable(), revision: v.string().regex(/^[1-9][0-9]{0,18}$/u), nextAt: v.date().nullable(),
})
const headers = { 'Cache-Control': 'private, no-store' }
const accessibleMembers = `
  SELECT m.user_id AS id, m.name, r.key AS role, r.name AS "roleName"
  FROM core.tenant_member_directory m
  JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id AND r.archived_at IS NULL
  WHERE m.tenant_id = $1 AND m.status = 'active' AND m.user_active AND 'analytics:manage' = ANY(r.permissions)
    AND (m.user_id = $2 OR $3 = 'tenant' OR ($3 = 'roles' AND r.key = ANY($4::text[])))
`

export interface DashboardReportScheduling {
  readonly clock: CronScheduleClock
  readonly available: boolean | ((authority: SqlExecutor, tenantId: string) => Promise<boolean>)
  readonly pdfAvailable?: (authority: SqlExecutor, tenantId: string) => Promise<boolean>
}

function scopeParameters(tenantId: string, dashboard: Pick<Dashboard, 'definition' | 'createdBy'>) {
  const { visibility } = dashboard.definition
  return [tenantId, dashboard.createdBy, visibility.kind, visibility.kind === 'roles' ? visibility.roleKeys : []] as const
}

export async function readDashboardReportRecipients(authority: SqlExecutor, tenantId: string,
  dashboard: Pick<Dashboard, 'definition' | 'createdBy'>, targets: DashboardReportSchedule['recipients'], userId?: string) {
  const users = targets.flatMap(target => target.kind === 'user' ? [target.userId] : [])
  const roles = targets.flatMap(target => target.kind === 'role' ? [target.roleKey] : [])
  const rows = await authority.query(`
    WITH members AS (${accessibleMembers})
    SELECT id FROM members WHERE (id = ANY($5::text[]) OR role = ANY($6::text[])) AND ($8::text IS NULL OR id = $8)
      AND EXISTS (SELECT 1 FROM members WHERE id = $2)
      AND ($7::text IS NULL OR EXISTS (SELECT 1 FROM core.workspaces
        WHERE tenant_id = $1 AND id = $7 AND archived_at IS NULL))
    ORDER BY id
  `, [...scopeParameters(tenantId, dashboard), users, roles, dashboard.definition.workspaceId ?? null, userId ?? null])
  return v.array(v.strictObject({ id: dashboardReportRequestedSchema.shape.userId })).parse(rows).map(row => row.id)
}

async function validateRecipients(authority: SqlExecutor, tenantId: string, dashboard: Dashboard, targets: DashboardReportSchedule['recipients']) {
  const users = targets.flatMap(target => target.kind === 'user' ? [target.userId] : [])
  const roles = targets.flatMap(target => target.kind === 'role' ? [target.roleKey] : [])
  const [matched] = await authority.query(`
    WITH members AS (${accessibleMembers})
    SELECT count(DISTINCT id) FILTER (WHERE id = ANY($5::text[]))::int AS users,
      count(DISTINCT role) FILTER (WHERE role = ANY($6::text[]))::int AS roles FROM members
  `, [...scopeParameters(tenantId, dashboard), users, roles])
  if (matched?.users !== users.length || matched.roles !== roles.length) {
    throw new WfError('validation.dashboard_report_recipients', 'Choose recipients who can open this dashboard')
  }
}

function stateVersion(dashboard: Dashboard, state: v.infer<typeof stateRow>, available: boolean) {
  return recordTag(['dashboard-report', dashboard.id, dashboard.revision, state.revision, state.nextAt?.toISOString() ?? null, available])
}

function response(dashboard: Dashboard, state: v.infer<typeof stateRow>, available: boolean) {
  const body = dashboardReportScheduleStateSchema.parse({ schedule: state.schedule, available, nextAt: state.nextAt?.toISOString() ?? null })
  return jsonResponse(body, 200, { ...headers, ETag: stateVersion(dashboard, state, available) })
}

export function createDashboardScheduleRoutes(kernel: TenantManagementKernel, scheduling: DashboardReportScheduling,
  ownerDashboard: (tx: SqlExecutor, authority: SqlExecutor, scope: ManagementScope, id: string, lock: boolean) => Promise<Dashboard>,
  content?: Pick<TenantContentRouter, 'read' | 'write'>): readonly HttpRoute[] {
  const { read, mutate } = tenantManagement(kernel, 'analytics:manage', 'session', content)
  async function load(tx: SqlExecutor, scope: ManagementScope, authority: SqlExecutor, id: string, lock = false) {
    const dashboard = await ownerDashboard(tx, authority, scope, id, lock)
    const [stored] = await tx.query(`SELECT ${columns} FROM plugin_analytics.dashboards WHERE tenant_id = $1 AND id = $2`, [scope.tenantId, id])
    const available = typeof scheduling.available === 'function' ? await scheduling.available(authority, scope.tenantId) : scheduling.available
    return { dashboard, state: stateRow.parse(stored), available }
  }

  return [{
    path, method: 'get', operationId: 'getDashboardReportSchedule', summary: 'Read an owned dashboard report schedule',
    authentication: 'required', parameters: [dashboardId],
    responses: { 200: { description: 'Dashboard report settings', schema: dashboardReportScheduleStateSchema, headers: etagHeader } },
    async handler({ params }) {
      const { dashboard, state, available } = await read((tx, scope, _, authority) => load(tx, scope, authority, dashboardIdSchema.parse(params.id)))
      return response(dashboard, state, available)
    },
  }, {
    path: `${path}/recipients`, method: 'get', operationId: 'listDashboardReportRecipients',
    summary: 'Find members and roles who can open an owned dashboard', authentication: 'required',
    parameters: [dashboardId, ...paging, { name: 'kind', in: 'query', required: true, schema: dashboardReportRecipientKindSchema },
      { name: 'q', in: 'query', required: false, schema: memberSearchSchema }],
    responses: { 200: { description: 'Dashboard report recipients', schema: dashboardReportRecipientsSchema } },
    async handler({ request, params }) {
      const id = dashboardIdSchema.parse(params.id)
      const search = new URL(request.url).searchParams
      const kind = dashboardReportRecipientKindSchema.parse(search.get('kind'))
      const query = memberSearchSchema.parse(search.get('q') ?? '')
      const result = await read(async (tx, scope, _, authority) => {
        const dashboard = await ownerDashboard(tx, authority, scope, id, false)
        const collection = `dashboard-recipients/${id}/${dashboard.revision}/${kind}/${canonicalJsonHash([query]).slice(0, 16)}`
        const { limit, after } = pagination(request, collection, dashboardReportRecipientIdSchema)
        const targets = kind === 'role' ? 'SELECT DISTINCT role AS id, "roleName" AS name FROM members' : 'SELECT id, name FROM members'
        const rows = await authority.query(`
          WITH members AS (${accessibleMembers}), targets AS (${targets})
          SELECT id, name FROM targets
          WHERE ($5::text IS NULL OR id > $5) AND ($6 = '' OR strpos(lower(name), lower($6)) > 0)
          ORDER BY id LIMIT $7
        `, [...scopeParameters(scope.tenantId, dashboard), after, query, limit + 1])
        return dashboardReportRecipientsSchema.parse(page(collection, dashboardReportRecipientsSchema.shape.items.parse(rows), limit))
      })
      return jsonResponse(result, 200, headers)
    },
  }, jsonBodyRoute({
    path, method: 'put', operationId: 'updateDashboardReportSchedule', summary: 'Save or pause an owned dashboard report schedule',
    authentication: 'required', parameters: [dashboardId, ifMatch], body: dashboardReportScheduleSchema, maxBodyBytes: 16_384,
    responses: { 200: { description: 'Saved dashboard report settings', schema: dashboardReportScheduleStateSchema, headers: etagHeader } },
  }, async ({ request, params }, schedule) => {
    const id = dashboardIdSchema.parse(params.id)
    const { dashboard, state, available } = await mutate(async (tx, scope, _, authority) => {
      const { dashboard, state, available } = await load(tx, scope, authority, id, true)
      checkRevision(request, stateVersion(dashboard, state, available))
      if (schedule.enabled && !available) throw new WfError('conflict.dashboard_report_unavailable', 'Report delivery is unavailable')
      if (schedule.enabled && schedule.format === 'pdf' && scheduling.pdfAvailable && !await scheduling.pdfAvailable(authority, scope.tenantId)) {
        throw new WfError('conflict.dashboard_report_pdf_unavailable', 'PDF rendering is unavailable')
      }
      const next = scheduling.clock.nextCronOccurrence(schedule.cron, schedule.timeZone, scope.now)
      if (!next || next <= scope.now) throw new WfError('validation.dashboard_report_cron', 'Choose a valid repeating time and time zone')
      const previous = state.schedule
      if (schedule.enabled || canonicalJsonHash(schedule.recipients) !== canonicalJsonHash(previous?.recipients ?? [])) {
        await validateRecipients(authority, scope.tenantId, dashboard, schedule.recipients)
      }
      const sameTiming = previous?.enabled && previous.cron === schedule.cron && previous.timeZone === schedule.timeZone
      const nextAt = schedule.enabled ? (sameTiming ? state.nextAt ?? next : next) : null
      const [saved] = await tx.query(`
        UPDATE plugin_analytics.dashboards SET report_schedule = $3::text::jsonb, next_report_at = $4, report_schedule_revision = report_schedule_revision + 1
        WHERE tenant_id = $1 AND id = $2 AND created_by = $5 RETURNING ${columns}
      `, [scope.tenantId, id, JSON.stringify(schedule), nextAt, scope.actor.id])
      return { dashboard, state: stateRow.parse(saved), available }
    })
    return response(dashboard, state, available)
  })]
}
