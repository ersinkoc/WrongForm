import { respondentAnalyticsBatchSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, RequestContextStore, selectPublishedAnalyticsEvents, TenantContentRouter } from '@wrongform/kernel'
import { respondentSessionIdSchema } from '../../api/schemas/respondent.js'
import { readJsonPayload } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { withRespondentSession } from './session-access.js'

function analyticsDevice(agent: string | null) {
  if (!agent) return 'unknown'
  if (/ipad|tablet|kindle|silk|android(?!.*mobile)/iu.test(agent)) return 'tablet'
  if (/mobile|iphone|ipod/iu.test(agent)) return 'mobile'
  return 'desktop'
}

export function createRespondentAnalyticsRoute({ database, requests, selectEvents, content }: {
  readonly database: DatabasePools
  readonly requests: RequestContextStore
  readonly selectEvents: typeof selectPublishedAnalyticsEvents
  readonly content?: Pick<TenantContentRouter, 'write'>
}): HttpRoute {
  return {
    path: '/api/public/v1/sessions/{id}/events', method: 'post', operationId: 'recordRespondentAnalytics',
    summary: 'Record interaction metadata for a published form',
    parameters: [{ in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema }],
    requestBody: respondentAnalyticsBatchSchema,
    rateLimit: ({ clientIp }) => ({ namespace: 'respondent-analytics-ip', subject: clientIp ?? 'unavailable', limit: 120, windowMs: 60_000 }),
    responses: {
      204: { description: 'Interaction metadata processed' },
      401: { description: 'Missing, expired or invalid form session credential' },
      410: { description: 'Closed form link' },
      413: { description: 'Analytics batch exceeds the byte limit' },
      422: { description: 'Analytics batch failed validation' },
      429: { description: 'Too many requests' },
    },
    async handler({ request, params, customDomain }) {
      const id = respondentSessionIdSchema.parse(params.id)
      const parsed = respondentAnalyticsBatchSchema.safeParse(await readJsonPayload(request, 16_384))
      if (!parsed.success) throw new WfError('validation.failed', 'The analytics batch failed validation')
      const { now } = requests.require()
      const restricted = request.headers.get('sec-gpc') === '1' || request.headers.get('dnt') === '1'
      await withRespondentSession(database, id, request.headers.get('authorization'), now, customDomain?.tenantId,
        async (tx, { form, link, session }) => {
          let events = selectEvents(form.schema, parsed.data.events, restricted)
          if (events.some(event => event.kind === 'submit')) {
            const [submitted] = await tx.query(`
              SELECT 1 FROM core.submissions
              WHERE tenant_id = $1 AND form_id = $2 AND form_version_id = $3 AND session_id = $4 LIMIT 1
            `, [link.tenantId, form.id, form.versionId, id])
            if (!submitted) events = events.filter(event => event.kind !== 'submit')
          }
          if (events.length > 0) {
            await tx.query('SELECT plugin_analytics.append_events($1, $2, $3, $4, $5, $6::text::jsonb, $7, $8)',
              [link.tenantId, form.id, form.versionId, id, now, JSON.stringify(events),
                restricted ? 'und' : session.locale, restricted ? 'unknown' : analyticsDevice(request.headers.get('user-agent'))])
          }
        }, { includeContacts: false, renew: false, allowReceiptReplay: true, ...(content && { content }) })
      return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
    },
  }
}
