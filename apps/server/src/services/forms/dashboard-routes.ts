import { v } from '@oxog/vld'
import { can, dashboardDefinitionSchema, dashboardIdSchema, dashboardSchema, dashboardSummarySchema, dashboardsPageSchema, newId, WfError } from '@wrongform/kernel'
import type { Dashboard, DashboardDefinition, DashboardWidgetResult, SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { analyticsVersionSchema, dashboardAskConfigSchema, dashboardSavedViewConfigSchema, dashboardScopeKindSchema, dashboardScopeOptionSchema, dashboardScopeOptionsSchema, dashboardWidgetIdSchema,
  dashboardWidgetResultSchema, dashboardWidgetTypesSchema, nodeIdSchema, readTenantPermissions } from '@wrongform/kernel'
import { pluginBundleUrl } from '../../http/import-map.js'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { readPinnedAggregate } from '../ai/ask.js'
import { openAggregatePlan } from '../ai/pinned-aggregate.js'
import type { AggregatePinKeys } from '../ai/pinned-aggregate.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { readDashboardSavedView } from '../submissions/list.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { checkRevision, etagHeader, ifMatch, recordTag } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import type { ManagementScope, TenantManagementKernel } from '../tenancy/tenant-management.js'
import { loadAnalyticsWorkflow, readWorkflowAnalytics } from '../workflow/analytics.js'
import { readDashboardFormMetrics } from './dashboard-form-metrics.js'
import { createDashboardScheduleRoutes } from './dashboard-scheduling.js'
import type { DashboardReportScheduling } from './dashboard-scheduling.js'
import { requireFormPermission } from './form-access.js'
import type { FormScope } from './form-access.js'
import { loadForm } from './form-records.js'
import { readFormResponseDistribution } from './response-distributions.js'

type DashboardKernel = TenantManagementKernel & Pick<WrongformKernel, 'registries' | 'isCurrentPlugin'>
type DashboardWidget = { readonly id: string; readonly type: string; readonly config?: unknown }
const dashboardId: HttpParameter = { name: 'id', in: 'path', required: true, schema: dashboardIdSchema }
const widgetId: HttpParameter = { name: 'widgetId', in: 'path', required: true, schema: dashboardWidgetIdSchema }
const path = '/api/v1/dashboards'
const itemPath = `${path}/{id}` as const
const dates = { createdAt: v.date(), updatedAt: v.date() }
const row = dashboardSchema.extend(dates)
const summaryRow = dashboardSummarySchema.extend({ ...dates, workspaceId: v.string().nullable() })
const accessRow = v.strictObject({ roleKey: v.string(), workspaceIds: v.array(v.string()) })
const columns = 'id, created_by AS "createdBy", revision::text, created_at AS "createdAt", updated_at AS "updatedAt"'
const visible = `tenant_id = $1 AND (definition->>'workspaceId' IS NULL OR definition->>'workspaceId' = ANY($3::text[]))
  AND (created_by = $2 OR definition->'visibility'->>'kind' = 'tenant'
    OR (definition->'visibility'->>'kind' = 'roles' AND (definition->'visibility'->'roleKeys') ? $4::text))`
const noStore = { 'Cache-Control': 'private, no-store' }
const unavailableWidget = () => new WfError('dashboard.widget.not_found', 'The dashboard widget is unavailable')

async function dashboardAccess(authority: SqlExecutor, scope: ManagementScope) {
  const [record] = await authority.query(`
    SELECT r.key AS "roleKey", ARRAY(SELECT w.id FROM core.workspaces w
      WHERE w.tenant_id = $1 AND w.archived_at IS NULL) AS "workspaceIds"
    FROM core.memberships m JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.status = 'active' AND r.archived_at IS NULL
  `, [scope.tenantId, scope.actor.id])
  if (!record) throw new WfError('auth.forbidden', 'An active organization membership is required')
  const { roleKey, workspaceIds } = accessRow.parse(record)
  return [scope.tenantId, scope.actor.id, workspaceIds, roleKey] as const
}

function dashboardRecord(value: unknown): Dashboard {
  const { createdAt, updatedAt, ...record } = row.parse(value)
  return { ...record, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() }
}

function etag(dashboard: Dashboard) {
  return recordTag(['dashboard', dashboard.id, dashboard.revision])
}

async function readDashboard(tx: SqlExecutor, access: Awaited<ReturnType<typeof dashboardAccess>>, id: string, lock = false) {
  const [record] = await tx.query(`SELECT ${columns}, definition FROM plugin_analytics.dashboards
    WHERE ${visible} AND id = $5 ${lock ? 'FOR UPDATE' : ''}`, [...access, id])
  if (!record) throw new WfError('dashboard.not_found', 'The dashboard was not found')
  return dashboardRecord(record)
}

export async function readDashboardForMember(tx: SqlExecutor, authority: SqlExecutor, scope: FormScope, id: string) {
  if (!can(scope.permissions, 'analytics:manage')) throw new WfError('auth.forbidden', 'Dashboard management permission is required')
  return readDashboard(tx, await dashboardAccess(authority, scope), id)
}

async function validateTargets(authority: SqlExecutor, access: Awaited<ReturnType<typeof dashboardAccess>>, definition: DashboardDefinition) {
  const [tenantId, , workspaces] = access
  if (definition.workspaceId && !workspaces.includes(definition.workspaceId)) {
    throw new WfError('validation.dashboard_workspace', 'Choose an active workspace in this organization')
  }
  if (definition.visibility.kind === 'roles') {
    const keys = definition.visibility.roleKeys
    const roles = await authority.query('SELECT key FROM core.roles WHERE tenant_id = $1 AND key = ANY($2::text[]) AND archived_at IS NULL', [tenantId, keys])
    if (roles.length !== keys.length) throw new WfError('validation.dashboard_roles', 'Choose active roles in this organization')
  }
}

function currentWidget(kernel: DashboardKernel, enabled: Awaited<ReturnType<typeof effectivePluginInstallations>>, type: string) {
  const provider = kernel.registries.dashboardWidgets.get(type)
  const installation = provider && enabled.get(provider.pluginId)
  return provider && installation && kernel.isCurrentPlugin?.(provider.pluginId, installation.candidate) ? provider : undefined
}

async function loadDashboardSourceForm(tx: SqlExecutor, authority: SqlExecutor, scope: FormScope, formId: string, workspaceId?: string) {
  const form = await loadForm(tx, scope, formIdSchema.parse(formId), 'analytics:read', false, authority)
  if (workspaceId && workspaceId !== form.workspaceId) throw unavailableWidget()
  return form
}

async function pinnedQuestion(tx: SqlExecutor, authority: SqlExecutor, scope: FormScope, config: unknown,
  ownerId: string, workspaceId: string | undefined, pinKeys: AggregatePinKeys | undefined) {
  const source = dashboardAskConfigSchema.safeParse(config)
  if (!source.success || !can(scope.permissions, 'ai:use')) return
  const { formId, pin } = source.data
  const recipe = openAggregatePlan(pinKeys, scope.tenantId, formId, pin)
  if (!recipe || recipe.ownerId !== ownerId) return
  const form = await loadDashboardSourceForm(tx, authority, scope, formId, workspaceId)
  requireFormPermission(scope, 'submissions:read', form.workspaceId)
  if (form.currentVersionId !== recipe.versionId || form.workspaceId !== recipe.workspaceId) return
  return { form, recipe }
}

async function validateWidgets(kernel: DashboardKernel, tx: SqlExecutor, authority: SqlExecutor, scope: ManagementScope,
  definition: DashboardDefinition, pinKeys?: AggregatePinKeys, previous?: DashboardDefinition) {
  const existing = new Map<string, string>(previous?.widgets.map((widget: DashboardWidget) => [widget.id, canonicalJsonHash(widget)]))
  const changed: readonly DashboardWidget[] = definition.widgets.filter((widget: DashboardWidget) => existing.get(widget.id) !== canonicalJsonHash(widget))
  if (changed.length === 0) return
  const enabled = await effectivePluginInstallations(authority, scope.tenantId)
  for (const widget of changed) {
    const provider = currentWidget(kernel, enabled, widget.type)
    if (!provider?.configSchema.safeParse(widget.config).success) {
      throw new WfError('validation.dashboard_widget', 'Choose an available widget with valid configuration')
    }
    if (widget.type === 'analytics/ask') {
      const permissions = await readTenantPermissions(authority, scope.actor.id, scope.tenantId)
      const current = permissions && await pinnedQuestion(tx, authority, { ...scope, permissions, locale: kernel.requests.require().locale },
        widget.config, scope.actor.id, definition.workspaceId, pinKeys)
      if (!current) throw new WfError('validation.dashboard_question', 'Ask the question again before adding it to this dashboard')
    }
  }
}

export async function readDashboardWidget(kernel: DashboardKernel, tx: SqlExecutor, authority: SqlExecutor, scope: FormScope,
  dashboard: Dashboard, id: string, requestSignal: AbortSignal, pinKeys?: AggregatePinKeys, includeOptions = false): Promise<DashboardWidgetResult> {
  requestSignal.throwIfAborted()
  const widget: DashboardWidget | undefined = dashboard.definition.widgets.find((item: DashboardWidget) => item.id === id)
  if (!widget) throw unavailableWidget()
  const enabled = await effectivePluginInstallations(authority, scope.tenantId)
  const provider = currentWidget(kernel, enabled, widget.type)
  if (!provider?.configSchema.safeParse(widget.config).success) throw unavailableWidget()
  const { locale } = scope
  const lifetime = new AbortController()
  const signal = AbortSignal.any([requestSignal, lifetime.signal])
  async function loadSourceForm(formId: string) {
    signal.throwIfAborted()
    return loadDashboardSourceForm(tx, authority, scope, formId, dashboard.definition.workspaceId)
  }
  try {
    const result = await provider.query(widget.config, {
      tenantId: scope.tenantId, locale, signal,
      async formMetrics(formId) {
        const form = await loadSourceForm(formId)
        const report = await readDashboardFormMetrics(tx, scope.tenantId, form.id, scope.now)
        signal.throwIfAborted()
        return { title: form.title, ...report }
      },
      async formChoiceDistribution(formId, version, fieldId) {
        const form = await loadSourceForm(formId)
        const result = await readFormResponseDistribution(tx, authority, kernel, scope, form, analyticsVersionSchema.parse(version), nodeIdSchema.parse(fieldId))
        signal.throwIfAborted()
        const field = result.fields.find(item => item.id === fieldId)
        if (!result.distribution || !field) throw unavailableWidget()
        return { ...result.distribution, title: form.title, fieldLabel: field.label }
      },
      async workflowMetrics(formId, workflowId, version, days) {
        const form = await loadSourceForm(formId)
        const workflow = await loadAnalyticsWorkflow(tx, scope.tenantId, workflowId)
        if (workflow.formId !== form.id) throw unavailableWidget()
        const { name, from, asOf, steps } = await readWorkflowAnalytics(tx, scope, workflowId, workflow.name, version, days)
        signal.throwIfAborted()
        return { title: form.title, name, version, from, asOf, steps }
      },
    })
    if (widget.type === 'analytics/saved-view') {
      const source = dashboardSavedViewConfigSchema.safeParse(result)
      if (!source.success) throw unavailableWidget()
      const { formId, viewId } = source.data
      const form = await loadSourceForm(formId)
      const preview = await readDashboardSavedView(tx, authority, kernel, scope, form, viewId, includeOptions)
      signal.throwIfAborted()
      return dashboardWidgetResultSchema.parse({ kind: 'saved-view', formId, viewId, title: form.title, ...preview })
    }
    if (widget.type === 'analytics/ask') {
      signal.throwIfAborted()
      const current = await pinnedQuestion(tx, authority, scope, result, dashboard.createdBy, dashboard.definition.workspaceId, pinKeys)
      if (!current) throw unavailableWidget()
      const { form, recipe: { question, query, title, chart, versionId, workspaceId } } = current
      const report = await readPinnedAggregate(tx, authority, kernel, { tenantId: scope.tenantId, formId: form.id, versionId, workspaceId }, locale, query)
      signal.throwIfAborted()
      return dashboardWidgetResultSchema.parse({ kind: 'ask', formTitle: form.title, question, title, chart, ...report })
    }
    signal.throwIfAborted()
    const parsed = dashboardWidgetResultSchema.safeParse(result)
    if (!parsed.success || parsed.data.kind === 'saved-view' || parsed.data.kind === 'ask') throw unavailableWidget()
    if (parsed.data.kind === 'extension' &&
        currentWidget(kernel, await effectivePluginInstallations(authority, scope.tenantId), widget.type) !== provider) throw unavailableWidget()
    signal.throwIfAborted()
    return parsed.data
  } catch (error) {
    if (error instanceof WfError && (['forms.not_found', 'workflow.not_found', 'workspace.not_found', 'saved_views.not_found',
      'auth.forbidden', 'plugin.permission_denied'].includes(error.code) ||
      (widget.type === 'analytics/saved-view' && error.code === 'validation.submission_query') ||
      (widget.type === 'analytics/ask' && ['validation.submission_query', 'validation.submission_aggregate'].includes(error.code)))) {
      throw unavailableWidget()
    }
    throw error
  } finally { lifetime.abort() }
}

export function createDashboardRoutes(kernel: DashboardKernel & Pick<WrongformKernel, 'listClientBundles'>, content?: Pick<TenantContentRouter, 'read' | 'write'>,
  pinKeys?: AggregatePinKeys, scheduling?: DashboardReportScheduling): readonly HttpRoute[] {
  const authority = tenantManagement(kernel, 'analytics:manage', 'session')
  const { read, mutate } = tenantManagement(kernel, 'analytics:manage', 'session', content)
  const scheduleRoutes = scheduling ? createDashboardScheduleRoutes(kernel, scheduling, async (tx, authority, scope, id, lock) => {
    const dashboard = await readDashboard(tx, await dashboardAccess(authority, scope), id, lock)
    if (dashboard.createdBy !== scope.actor.id) throw new WfError('auth.forbidden', 'Only the dashboard owner can manage its report')
    return dashboard
  }, content) : []
  return [...scheduleRoutes, {
    path: `${path}/widget-types`, method: 'get', operationId: 'listDashboardWidgetTypes', summary: 'List installed dashboard extensions',
    authentication: 'required', responses: { 200: { description: 'Active dashboard extensions', schema: dashboardWidgetTypesSchema } },
    async handler() {
      const { tenantId, enabled } = await authority.read(async (tx, scope) => ({
        tenantId: scope.tenantId, enabled: await effectivePluginInstallations(tx, scope.tenantId),
      }))
      const bundles = (await kernel.listClientBundles(tenantId)).filter(bundle => bundle.entry === 'builder' && bundle.pluginId !== 'analytics')
      const urls = new Map(bundles.map(bundle => [bundle.pluginId, pluginBundleUrl(bundle)]))
      const types = kernel.registries.dashboardWidgets.list({ pluginIds: [...urls.keys()] }).flatMap(widget => {
        const moduleUrl = urls.get(widget.pluginId)
        if (!moduleUrl || !currentWidget(kernel, enabled, widget.fullName)) return []
        return [{ type: widget.fullName, pluginId: widget.pluginId, label: widget.label, defaultSize: widget.defaultSize, moduleUrl }]
      }).sort((left, right) => left.type.localeCompare(right.type, 'en'))
      return jsonResponse(dashboardWidgetTypesSchema.parse(types), 200, noStore)
    },
  }, {
    path: `${path}/options`, method: 'get', operationId: 'listDashboardScopeOptions', summary: 'List active dashboard sharing targets',
    authentication: 'required', parameters: [...paging, { name: 'kind', in: 'query', required: true, schema: dashboardScopeKindSchema }],
    responses: { 200: { description: 'Dashboard sharing targets', schema: dashboardScopeOptionsSchema } },
    async handler({ request }) {
      const kind = dashboardScopeKindSchema.parse(new URL(request.url).searchParams.get('kind'))
      const collection = `dashboard-options-${kind}`
      const { limit, after } = pagination(request, collection, dashboardScopeOptionSchema.shape.id)
      const entries = await authority.read(async (tx, scope) => {
        const sql = kind === 'roles'
          ? 'SELECT key AS id, name FROM core.roles WHERE tenant_id = $1 AND archived_at IS NULL AND ($2::text IS NULL OR key > $2) ORDER BY key LIMIT $3'
          : 'SELECT id, name FROM core.workspaces WHERE tenant_id = $1 AND archived_at IS NULL AND ($2::text IS NULL OR id > $2) ORDER BY id LIMIT $3'
        return (await tx.query(sql, [scope.tenantId, after, limit + 1])).map(result => dashboardScopeOptionSchema.parse(result))
      })
      return jsonResponse(dashboardScopeOptionsSchema.parse(page(collection, entries, limit)), 200, noStore)
    },
  }, {
    path: `${itemPath}/widgets/{widgetId}`, method: 'get', operationId: 'getDashboardWidget', summary: 'Read authorized dashboard widget data',
    authentication: 'required', parameters: [dashboardId, widgetId,
      { in: 'query', name: 'includeOptions', required: false, schema: v.enum(['true', 'false']) }],
    responses: { 200: { description: 'Dashboard widget data from the saved source', schema: dashboardWidgetResultSchema } },
    async handler({ request, params }) {
      const id = dashboardIdSchema.parse(params.id)
      const widget = dashboardWidgetIdSchema.parse(params.widgetId)
      const result = await read(async (tx, scope, _, authority) => {
        const record = await readDashboard(tx, await dashboardAccess(authority, scope), id)
        const permissions = await readTenantPermissions(authority, scope.actor.id, scope.tenantId)
        if (!permissions) throw unavailableWidget()
        return readDashboardWidget(kernel, tx, authority, { ...scope, permissions, locale: kernel.requests.require().locale },
          record, widget, request.signal, pinKeys, new URL(request.url).searchParams.get('includeOptions') === 'true')
      })
      return jsonResponse(result, 200, noStore)
    },
  }, {
    path, method: 'get', operationId: 'listDashboards', summary: 'List visible analytics dashboards',
    authentication: 'required', parameters: paging, responses: { 200: { description: 'Dashboard summaries', schema: dashboardsPageSchema } },
    async handler({ request }) {
      const { limit, after } = pagination(request, 'dashboards', dashboardIdSchema)
      const items = await read(async (tx, scope, _, authority) => {
        const access = await dashboardAccess(authority, scope)
        const rows = await tx.query(`SELECT ${columns}, definition->>'name' AS name,
          definition->>'workspaceId' AS "workspaceId", definition->'visibility' AS visibility
          FROM plugin_analytics.dashboards WHERE ${visible} AND ($5::text IS NULL OR id > $5) ORDER BY id LIMIT $6`, [...access, after, limit + 1])
        return rows.map(raw => {
          const { workspaceId, createdAt, updatedAt, ...entry } = summaryRow.parse(raw)
          return { ...entry, ...(workspaceId && { workspaceId }), createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() }
        })
      })
      return jsonResponse(dashboardsPageSchema.parse(page('dashboards', items, limit)), 200, noStore)
    },
  }, {
    path: itemPath, method: 'get', operationId: 'getDashboard', summary: 'Read an analytics dashboard',
    authentication: 'required', parameters: [dashboardId],
    responses: { 200: { description: 'Dashboard definition', schema: dashboardSchema, headers: etagHeader } },
    async handler({ params }) {
      const id = dashboardIdSchema.parse(params.id)
      const result = await read(async (tx, scope, _, authority) => readDashboard(tx, await dashboardAccess(authority, scope), id))
      return jsonResponse(result, 200, { ...noStore, ETag: etag(result) })
    },
  }, jsonBodyRoute({
    path, method: 'post', operationId: 'createDashboard', summary: 'Create an analytics dashboard',
    authentication: 'required', parameters: [idempotencyKey], body: dashboardDefinitionSchema, maxBodyBytes: 65_536,
    responses: { 201: { description: 'Dashboard created', schema: dashboardSchema, headers: { ...etagHeader, Location: v.string() } } },
  }, async ({ request }, definition) => {
    const result = await mutate(async (tx, scope, _, authority) => {
      await validateTargets(authority, await dashboardAccess(authority, scope), definition)
      return replayCreation(tx, { tenantId: scope.tenantId, actorId: scope.actor.id, operation: 'dashboard.create' },
        request.headers.get('idempotency-key'), [canonicalJsonHash(definition)], dashboardSchema, async () => {
          await validateWidgets(kernel, tx, authority, scope, definition, pinKeys)
          const [stored] = await tx.query(`INSERT INTO plugin_analytics.dashboards (id, tenant_id, definition, created_by)
            VALUES ($1,$2,$3,$4) RETURNING ${columns}, definition`, [newId('dsh'), scope.tenantId, definition, scope.actor.id])
          return dashboardRecord(stored)
        })
    })
    return jsonResponse(result, 201, { ...noStore, ETag: etag(result), Location: path + '/' + result.id })
  }), jsonBodyRoute({
    path: itemPath, method: 'patch', operationId: 'updateDashboard', summary: 'Save a dashboard definition and sharing rules',
    authentication: 'required', parameters: [dashboardId, ifMatch], body: dashboardDefinitionSchema, maxBodyBytes: 65_536,
    responses: { 200: { description: 'Dashboard updated', schema: dashboardSchema, headers: etagHeader } },
  }, async ({ request, params }, definition) => {
    const id = dashboardIdSchema.parse(params.id)
    const result = await mutate(async (tx, scope, _, authority) => {
      const access = await dashboardAccess(authority, scope)
      const current = await readDashboard(tx, access, id, true)
      if (current.createdBy !== scope.actor.id) throw new WfError('auth.forbidden', 'Only the dashboard owner can make changes')
      checkRevision(request, etag(current))
      await validateTargets(authority, access, definition)
      await validateWidgets(kernel, tx, authority, scope, definition, pinKeys, current.definition)
      const [stored] = await tx.query(`UPDATE plugin_analytics.dashboards SET definition = $3, revision = revision + 1, updated_at = clock_timestamp()
        WHERE tenant_id = $1 AND id = $2 AND created_by = $4 RETURNING ${columns}, definition`, [scope.tenantId, id, definition, scope.actor.id])
      return dashboardRecord(stored)
    })
    return jsonResponse(result, 200, { ...noStore, ETag: etag(result) })
  })]
}
