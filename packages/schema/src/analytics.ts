import { v } from '@oxog/vld'
import type { FormSchema } from './types.js'
import { nodeIdSchema, pageIdSchema } from './validators.js'

const durationMs = v.number().int().min(0).max(86_400_000)

const respondentAnalyticsEventSchema = v.discriminatedUnion('kind', [
  v.strictObject({ kind: v.literal('view') }),
  v.strictObject({ kind: v.literal('start') }),
  v.strictObject({ kind: v.literal('page_enter'), pageId: pageIdSchema }),
  v.strictObject({ kind: v.literal('page_leave'), pageId: pageIdSchema, durationMs }),
  v.strictObject({ kind: v.literal('field_focus'), nodeId: nodeIdSchema }),
  v.strictObject({ kind: v.literal('field_blur'), nodeId: nodeIdSchema, durationMs, hadError: v.boolean() }),
  v.strictObject({ kind: v.literal('validation_error'), nodeId: nodeIdSchema, code: v.enum(['core.required', 'invalid']) }),
  v.strictObject({ kind: v.literal('abandon'), pageId: pageIdSchema }),
  v.strictObject({ kind: v.literal('submit') }),
])

export const respondentAnalyticsBatchSchema = v.strictObject({
  events: v.array(respondentAnalyticsEventSchema).min(1).max(64),
})

export type RespondentAnalyticsEvent = v.infer<typeof respondentAnalyticsEventSchema>

export function selectPublishedAnalyticsEvents(
  form: FormSchema,
  events: readonly RespondentAnalyticsEvent[],
  privacyRestricted: boolean,
): RespondentAnalyticsEvent[] {
  if (!form.settings.analytics.enabled) return []
  if (privacyRestricted) return events.filter(event => event.kind === 'view' || event.kind === 'submit')

  const pageIds = new Set(form.pages.map(page => page.id))
  return events.filter(event => {
    if ('pageId' in event) return pageIds.has(event.pageId)
    if ('nodeId' in event) {
      const field = form.nodes[event.nodeId]
      return field?.kind === 'field' && field.sensitive !== true && field.analytics?.exclude !== true
    }
    return true
  })
}

export const analyticsDaySchema = v.iso.date().refine(day => !day.startsWith('0000-'), 'Expected a Gregorian calendar date.')
export const analyticsVersionSchema = v.number().int().min(1).max(2_147_483_647)
export const analyticsDeviceSchema = v.enum(['desktop', 'mobile', 'tablet', 'unknown'])
const count = v.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const funnelCounts = { views: count, starts: count, submissions: count }
export const formAnalyticsTotalsSchema = v.strictObject(funnelCounts)
const reportPeriod = { from: analyticsDaySchema, to: analyticsDaySchema }

export const formAnalyticsFunnelSchema = v.strictObject({
  ...reportPeriod,
  title: v.string(),
  responsesAvailable: v.boolean().default(false),
  totals: formAnalyticsTotalsSchema,
  days: v.array(v.strictObject({ day: analyticsDaySchema, ...funnelCounts })),
  versions: v.array(v.strictObject({ version: analyticsVersionSchema, ...funnelCounts })),
  devices: v.array(v.strictObject({ device: analyticsDeviceSchema, ...funnelCounts })),
  locales: v.array(v.strictObject({ locale: v.string(), ...funnelCounts })),
  availableVersions: v.array(analyticsVersionSchema),
})

const interactionCounts = { label: v.string().nullable(), durationMs: count, abandons: count }
export const formAnalyticsFieldsSchema = v.strictObject({
  ...reportPeriod,
  pages: v.array(v.strictObject({ id: pageIdSchema, entries: count, exits: count, ...interactionCounts })),
  fields: v.array(v.strictObject({ id: nodeIdSchema, focuses: count, blurs: count, errorBlurs: count,
    validationErrors: count, ...interactionCounts })),
})

export type FormAnalyticsFunnel = v.infer<typeof formAnalyticsFunnelSchema>
export type FormAnalyticsFields = v.infer<typeof formAnalyticsFieldsSchema>

export const formChoiceDistributionSchema = v.strictObject({
  fieldId: nodeIdSchema,
  multiple: v.boolean(),
  choices: v.array(v.strictObject({ label: v.string(), count: count.nullable() })),
})

export const formAnalyticsResponsesSchema = v.strictObject({
  version: analyticsVersionSchema.nullable(),
  fields: v.array(v.strictObject({ id: nodeIdSchema, label: v.string() })),
  distribution: formChoiceDistributionSchema.nullable(),
})

export type FormChoiceDistribution = v.infer<typeof formChoiceDistributionSchema>
export type FormAnalyticsResponses = v.infer<typeof formAnalyticsResponsesSchema>
