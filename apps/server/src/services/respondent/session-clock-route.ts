import { pageTimeLimits, WfError } from '@wrongform/kernel'
import type { DatabasePools, RequestContextStore, TenantContentRouter } from '@wrongform/kernel'
import { respondentClockSchema, respondentSessionIdSchema, respondentTimeLeftSchema } from '../../api/schemas/respondent.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { withRespondentSession } from './session-access.js'
import { enterPage, timeLeft } from './time-limits.js'

export function createRespondentClockRoute({ database, requests, content }: {
  readonly database: DatabasePools
  readonly requests: RequestContextStore
  readonly content?: Pick<TenantContentRouter, 'write'>
}): HttpRoute {
  return jsonBodyRoute({
    path: '/api/public/v1/sessions/{id}/clock', method: 'post', operationId: 'readRespondentClock',
    summary: 'Record the open page and read the time left',
    parameters: [{ in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema }],
    body: respondentClockSchema, maxBodyBytes: 1_024,
    responses: {
      200: { description: 'Time left on the server clock', schema: respondentTimeLeftSchema },
      401: { description: 'Missing, expired or invalid form session credential' },
      410: { description: 'Closed form link' }, 422: { description: 'Page is unknown' },
    },
  }, async ({ request, params, customDomain }, { pageId }) => {
    const id = respondentSessionIdSchema.parse(params.id)
    const { now } = requests.require()
    const left = await withRespondentSession(database, id, request.headers.get('authorization'), now, customDomain?.tenantId,
      async (tx, { form: { schema }, link, session }) => {
        if (pageId !== null && !schema.pages.some(page => page.id === pageId)) {
          throw new WfError('validation.clock_page', 'The page is not part of this published form')
        }
        // Without page limits there is nothing to enforce, so no page history is kept.
        if (pageTimeLimits(schema).size === 0) return timeLeft(schema, session.nowAnchor.getTime(), {}, now.getTime())
        const clock = enterPage(session.pageClock ?? {}, pageId, now.getTime())
        await tx.query('UPDATE core.respondent_sessions SET page_clock = $3::text::jsonb WHERE tenant_id = $1 AND id = $2',
          [link.tenantId, id, JSON.stringify(clock)])
        return timeLeft(schema, session.nowAnchor.getTime(), clock, now.getTime())
      }, { includeContacts: false, ...(content && { content }) })
    return jsonResponse(left, 200, { 'Cache-Control': 'no-store' })
  })
}
