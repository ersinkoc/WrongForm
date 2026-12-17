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
