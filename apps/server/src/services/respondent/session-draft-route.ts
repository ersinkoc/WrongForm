import { WfError } from '@wrongform/kernel'
import type { DatabasePools, RequestContextStore } from '@wrongform/kernel'
import { respondentDraftSchema, respondentSessionIdSchema } from '../../api/schemas/respondent.js'
import { jsonBodyRoute } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { encodeLinkPrefill } from '../links/link-records.js'
import { withRespondentSession } from './session-access.js'
import type { PreparedRespondent } from './session-start.js'

function editedDraftValues({ form, session }: PreparedRespondent, proposed: Readonly<Record<string, unknown>>) {
  const locked = new Set(session.lockedKeys)
  const editable = new Set(Object.values(form.schema.nodes).flatMap(node =>
    'key' in node && node.logic?.value === undefined && !locked.has(node.key) ? [node.key] : []))
  return Object.fromEntries([
    ...Object.entries(proposed).filter(([key]) => editable.has(key)),
    ...Object.entries(session.initialValues).filter(([key]) => locked.has(key)),
  ])
}

export function createRespondentDraftRoute({ database, requests }: {
  readonly database: DatabasePools
  readonly requests: RequestContextStore
}): HttpRoute {
  return jsonBodyRoute({
    path: '/api/public/v1/sessions/{id}/draft', method: 'put', operationId: 'saveRespondentDraft', summary: 'Save the current form draft',
    parameters: [{ in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema }],
    body: respondentDraftSchema, maxBodyBytes: 1_048_576,
    responses: {
      204: { description: 'Draft saved' }, 401: { description: 'Missing, expired or invalid form session credential' },
      409: { description: 'The current form session was already submitted' },
      410: { description: 'Closed form link' }, 422: { description: 'Drafts are disabled or page is unknown' },
    },
  }, async ({ request, params, customDomain }, input) => {
    const id = respondentSessionIdSchema.parse(params.id)
    const { now } = requests.require()
    await withRespondentSession(database, id, request.headers.get('authorization'), now, customDomain?.tenantId, async (tx, respondent) => {
      const { schema } = respondent.form
      if (!schema.settings.saveAndResume.enabled) throw new WfError('validation.draft_disabled', 'The published form does not save drafts')
      if (input.pageId !== null && !schema.pages.some(page => page.id === input.pageId)) {
        throw new WfError('validation.draft_page', 'The draft page is not part of this published form')
      }
      const [submitted] = await tx.query(`
        SELECT id FROM core.submissions WHERE tenant_id = $1 AND form_id = $2 AND session_id = $3 LIMIT 1
      `, [respondent.link.tenantId, respondent.form.id, id])
      if (submitted) throw new WfError('conflict.respondent_submitted', 'The form session was already submitted')
      const values = editedDraftValues(respondent, input.values)
      await tx.query(`
        INSERT INTO core.respondent_drafts AS draft (session_id, tenant_id, values, current_page_id, updated_at, expires_at)
        VALUES ($1,$2,$3::text::jsonb,$4,clock_timestamp(),$5)
        ON CONFLICT (session_id) DO UPDATE SET values = EXCLUDED.values, current_page_id = EXCLUDED.current_page_id,
          updated_at = EXCLUDED.updated_at, expires_at = EXCLUDED.expires_at
        WHERE draft.tenant_id = EXCLUDED.tenant_id
      `, [id, respondent.link.tenantId, encodeLinkPrefill(values), input.pageId, respondent.session.expiresAt])
    })
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
  })
}
