import { WfError } from '@wrongform/kernel'
import type { DatabasePools, RequestContextStore, TenantContentRouter } from '@wrongform/kernel'
import { respondentDraftSchema, respondentSessionIdSchema } from '../../api/schemas/respondent.js'
import { jsonBodyRoute } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { withRespondentSession } from './session-access.js'
import { saveRespondentDraft } from './session-draft-storage.js'
import type { DraftKeys } from './session-draft-storage.js'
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

export function createRespondentDraftRoute({ database, requests, draftKeys, content }: {
  readonly database: DatabasePools
  readonly requests: RequestContextStore
  readonly draftKeys?: DraftKeys
  readonly content?: Pick<TenantContentRouter, 'write'>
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
    await withRespondentSession(database, id, request.headers.get('authorization'), now, customDomain?.tenantId,
      async (tx, respondent, _linkAtLimit, authority) => {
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
        await saveRespondentDraft(tx, respondent, values, input.pageId, draftKeys, authority)
      }, { ...(draftKeys && { contactKeys: draftKeys }), ...(content && { content }) })
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
  })
}
