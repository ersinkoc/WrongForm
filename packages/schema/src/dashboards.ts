import { v } from '@oxog/vld'
import { aggregateReportSchema, askAggregateInputSchema, sealedAggregatePlanSchema } from './aggregate-ask.js'
import { analyticsDaySchema, analyticsVersionSchema, formAnalyticsTotalsSchema, formChoiceDistributionSchema } from './analytics.js'
import { savedViewIdSchema, scheduleCronSchema, scheduleZoneSchema, submissionAssigneeIdSchema, submissionListItemSchema, submissionQueryFieldSchema } from './inbox.js'
import { formSettingsSchema, nodeIdSchema, pluginIdSchema, textSchema } from './validators.js'
import { workflowAnalyticsSchema } from './workflow-analytics.js'
import { workflowIdSchema } from './workflow-primitives.js'

const columns = 12
const rows = 256
const widgetLimit = 48
export const dashboardWidgetIdSchema = v.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/u)
const widgetType = v.string().regex(/^[a-z][a-z0-9-]{1,39}\/[a-z][a-z0-9-]{0,62}$/u)
const workspaceId = v.string().regex(/^ws_[0-9A-HJKMNP-TV-Z]{26}$/u)
const roleKey = v.string().regex(/^[a-z0-9][a-z0-9-]{1,47}$/u)
const name = v.string().trim().min(1).max(160).regex(/^[^\p{Cc}]+$/u)

export const dashboardWidgetSizeSchema = v.strictObject({
  w: v.number().int().min(1).max(columns),
  h: v.number().int().min(1).max(rows),
})

export const dashboardWidgetTypesSchema = v.array(v.strictObject({
  type: widgetType, pluginId: pluginIdSchema, label: textSchema, defaultSize: dashboardWidgetSizeSchema, moduleUrl: v.string(),
}))
export type DashboardPluginWidget = v.infer<typeof dashboardWidgetTypesSchema>[number]

const box = dashboardWidgetSizeSchema.extend({
  widgetId: dashboardWidgetIdSchema,
  x: v.number().int().min(0).max(columns - 1),
  y: v.number().int().min(0).max(rows - 1),
}).refine(cell => cell.x + cell.w <= columns && cell.y + cell.h <= rows, 'Widget position is outside the dashboard grid.')

const widget = v.strictObject({ id: dashboardWidgetIdSchema, type: widgetType, config: v.json() })
const visibility = v.discriminatedUnion('kind', [
  v.strictObject({ kind: v.literal('private') }),
  v.strictObject({ kind: v.literal('tenant') }),
  v.strictObject({ kind: v.literal('roles'), roleKeys: v.array(roleKey).min(1).max(64)
    .refine(keys => new Set(keys).size === keys.length, 'Choose distinct dashboard roles.') }),
])

function overlaps(left: v.infer<typeof box>, right: v.infer<typeof box>) {
  return left.x < right.x + right.w && right.x < left.x + left.w &&
    left.y < right.y + right.h && right.y < left.y + left.h
}

export const dashboardDefinitionSchema = v.strictObject({
  name,
  workspaceId: workspaceId.exactOptional(),
  visibility,
  layout: v.array(box).max(widgetLimit),
  widgets: v.array(widget).max(widgetLimit),
}).refine(({ layout, widgets }) => {
  const ids = new Set(widgets.map(item => item.id))
  const placed = new Set(layout.map(item => item.widgetId))
  return ids.size === widgets.length && placed.size === layout.length && ids.size === placed.size &&
    layout.every(item => ids.has(item.widgetId))
}, 'Each dashboard widget must have one matching grid position.')
  .refine(({ layout }) => !layout.some((item, index) => layout.slice(index + 1).some(other => overlaps(item, other))),
    'Dashboard widgets cannot overlap.')

export type DashboardDefinition = v.infer<typeof dashboardDefinitionSchema>

export const dashboardIdSchema = v.string().regex(/^dsh_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const dashboardSchema = v.strictObject({
  id: dashboardIdSchema,
  definition: dashboardDefinitionSchema,
  createdBy: v.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u),
  revision: v.string().regex(/^[1-9][0-9]{0,18}$/u),
  createdAt: v.iso.datetime(),
  updatedAt: v.iso.datetime(),
})
export const dashboardSummarySchema = dashboardSchema.omit({ definition: true }).extend({ name, workspaceId: workspaceId.exactOptional(), visibility })
export const dashboardsPageSchema = v.strictObject({ items: v.array(dashboardSummarySchema), nextCursor: v.string().nullable() })
export type Dashboard = v.infer<typeof dashboardSchema>
export type DashboardsPage = v.infer<typeof dashboardsPageSchema>

export const dashboardScopeKindSchema = v.enum(['roles', 'workspaces'])
export const dashboardScopeOptionSchema = v.strictObject({ id: v.union([workspaceId, roleKey]), name: v.string() })
export const dashboardScopeOptionsSchema = v.strictObject({
  items: v.array(dashboardScopeOptionSchema),
  nextCursor: v.string().nullable(),
})
export type DashboardScopeKind = v.infer<typeof dashboardScopeKindSchema>
export type DashboardScopeOptions = v.infer<typeof dashboardScopeOptionsSchema>

export const dashboardReportRecipientKindSchema = v.enum(['user', 'role'])
const reportRecipient = v.discriminatedUnion('kind', [
  v.strictObject({ kind: v.literal('user'), userId: submissionAssigneeIdSchema }),
  v.strictObject({ kind: v.literal('role'), roleKey, mode: v.literal('each') }),
])
export const dashboardReportScheduleSchema = v.strictObject({
  cron: scheduleCronSchema, timeZone: scheduleZoneSchema, format: v.enum(['pdf', 'link']), enabled: v.boolean(),
  recipients: v.array(reportRecipient).min(1).max(20).refine(items =>
    new Set(items.map(item => item.kind === 'user' ? item.userId : item.roleKey)).size === items.length, 'Choose distinct recipients.'),
})
export const dashboardReportScheduleStateSchema = v.strictObject({
  schedule: dashboardReportScheduleSchema.nullable(), nextAt: v.iso.datetime().nullable(), available: v.boolean(),
})
export const dashboardReportRecipientIdSchema = v.union([submissionAssigneeIdSchema, roleKey])
export const dashboardReportRecipientsSchema = v.strictObject({
  items: v.array(v.strictObject({ id: dashboardReportRecipientIdSchema, name: v.string() })), nextCursor: v.string().nullable(),
})
export type DashboardReportRecipientKind = v.infer<typeof dashboardReportRecipientKindSchema>
export type DashboardReportSchedule = v.infer<typeof dashboardReportScheduleSchema>
export type DashboardReportScheduleState = v.infer<typeof dashboardReportScheduleStateSchema>

const metric = v.enum(['views', 'starts', 'submissions'])
export const dashboardFormConfigSchema = v.strictObject({
  formId: v.string().regex(/^frm_[0-9A-HJKMNP-TV-Z]{26}$/u),
})
export const dashboardMetricConfigSchema = dashboardFormConfigSchema.extend({ metric })
const period = { title: v.string(), from: analyticsDaySchema, to: analyticsDaySchema }
const value = formAnalyticsTotalsSchema.shape.views
export const dashboardMetricSchema = v.strictObject({
  kind: v.literal('metric'), metric, value, ...period,
})
const series = v.strictObject({
  kind: v.literal('series'), metric, ...period,
  points: v.array(v.strictObject({ day: analyticsDaySchema, value })).length(30),
})
const funnel = v.strictObject({ kind: v.literal('funnel'), totals: formAnalyticsTotalsSchema, ...period })
const chart = v.enum(['bar', 'pie'])
export const dashboardDistributionConfigSchema = dashboardFormConfigSchema.extend({ version: analyticsVersionSchema, fieldId: nodeIdSchema, chart })
const distribution = formChoiceDistributionSchema.extend({
  kind: v.literal('distribution'), title: v.string(), fieldLabel: v.string(), version: analyticsVersionSchema, chart,
})
export const dashboardWorkflowConfigSchema = dashboardFormConfigSchema.extend({
  workflowId: workflowIdSchema, version: analyticsVersionSchema, days: v.union([v.literal(7), v.literal(30), v.literal(90)]),
})
const workflow = workflowAnalyticsSchema.omit({ availableVersions: true }).extend({ kind: v.literal('workflow'), title: v.string() })
export const dashboardSavedViewConfigSchema = dashboardFormConfigSchema.extend({ viewId: savedViewIdSchema })
export const dashboardAskConfigSchema = dashboardFormConfigSchema.extend({ pin: sealedAggregatePlanSchema })
const ask = aggregateReportSchema.extend({ kind: v.literal('ask'), question: askAggregateInputSchema.shape.question, formTitle: v.string() })
export const dashboardSavedViewLimit = 10
const savedView = dashboardSavedViewConfigSchema.extend({
  kind: v.literal('saved-view'), title: v.string(), name: v.string(), hasMore: v.boolean(),
  columns: v.array(submissionQueryFieldSchema).min(1).max(501),
  statuses: formSettingsSchema.shape.statuses,
  rows: v.array(submissionListItemSchema.pick({ id: true, number: true, cells: true, truncatedColumns: true })).max(dashboardSavedViewLimit),
})
type WidgetData = string | number | boolean | null | WidgetData[] | { [key: string]: WidgetData }
const extension = v.strictObject({
  kind: v.literal('extension'), title: v.string().min(1).max(160), summary: v.string().min(1).max(1_000), data: v.json<WidgetData>(),
})
export type DashboardExtension = v.infer<typeof extension>

function fitsExtensionPayload(result: DashboardExtension): boolean {
  let remainingBytes = 32_768
  for (const character of JSON.stringify(result)) {
    const point = character.codePointAt(0) ?? 0
    remainingBytes -= point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4
    if (remainingBytes < 0) return false
  }
  return true
}

export const dashboardWidgetResultSchema: v.Schema<DashboardWidgetResult, unknown, unknown> =
  v.discriminatedUnion('kind', [dashboardMetricSchema, series, funnel, distribution, workflow, savedView, ask, extension])
  .refine(result => result.kind !== 'extension' || fitsExtensionPayload(result), 'Widget result exceeds the size limit.')
  .refine(result => result.kind !== 'series' || (result.points[0]?.day === result.from && result.points.at(-1)?.day === result.to &&
    result.points.every(({ day }, index) => Date.parse(day) === Date.parse(result.from) + index * 86_400_000)), 'Expected consecutive dates for the chart period.')
export type DashboardMetric = v.infer<typeof dashboardMetricSchema>
export type DashboardSeries = v.infer<typeof series>
export type DashboardFunnel = v.infer<typeof funnel>
export type DashboardDistribution = v.infer<typeof distribution>
export type DashboardWorkflow = v.infer<typeof workflow>
export type DashboardSavedView = v.infer<typeof savedView>
export type DashboardAsk = v.infer<typeof ask>
export type DashboardWidgetResult = DashboardMetric | DashboardSeries | DashboardFunnel | DashboardDistribution | DashboardWorkflow | DashboardSavedView | DashboardAsk | DashboardExtension
