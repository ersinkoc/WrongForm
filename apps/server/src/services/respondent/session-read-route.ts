import type { DatabasePools, WrongformKernel } from '@wrongform/kernel'
import { respondentBootstrapSchema, respondentSessionIdSchema } from '../../api/schemas/respondent.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { createRespondentBootstrap, lockedRuntimeBundles, respondentPresentation } from './bootstrap.js'
import { readSavedRespondentDraft, withRespondentSession } from './session-access.js'

export function createRespondentReadRoute({ database, kernel, development = false }: {
  readonly database: DatabasePools
  readonly kernel: Pick<WrongformKernel, 'hooks' | 'listClientBundles' | 'requests'>
  readonly development?: boolean
}): HttpRoute {
  return {
    path: '/api/public/v1/sessions/{id}', method: 'get', operationId: 'readRespondentSession', summary: 'Reopen a form session',
    parameters: [{ in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema }],
    responses: {
      200: { description: 'Pinned form, settings and saved draft', schema: respondentBootstrapSchema },
      401: { description: 'Missing, expired or invalid form session credential' }, 410: { description: 'Closed form link' },
    },
    async handler({ request, params, requestId }) {
      const sessionId = respondentSessionIdSchema.parse(params.id)
      const { now } = kernel.requests.require()
      const { respondent, draft } = await withRespondentSession(database, sessionId, request.headers.get('authorization'), now, async (tx, respondent) => ({
        respondent, draft: await readSavedRespondentDraft(tx, respondent.link.tenantId, sessionId, now),
      }))
      const { tenantId } = respondent.link
      const [presentation, bundles] = await Promise.all([
        respondentPresentation(database, tenantId, respondent.form.id), kernel.listClientBundles(tenantId),
      ])
      const plugins = lockedRuntimeBundles(bundles, respondent.form.pluginLock, development)
      const bootstrap = await createRespondentBootstrap(respondent, { ...presentation, requestId, plugins, hooks: kernel.hooks,
        verified: respondent.verified, ...(draft && { draft }) })
      return jsonResponse(bootstrap, 200, { 'Cache-Control': 'no-store' })
    },
  }
}
