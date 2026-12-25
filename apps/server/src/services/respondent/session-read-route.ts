import { WfError } from '@wrongform/kernel'
import type { DatabasePools, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { respondentBootstrapSchema, respondentLocaleSchema, respondentSessionIdSchema } from '../../api/schemas/respondent.js'
import type { RespondentDraft } from '../../api/schemas/respondent.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import type { MapService } from '../maps/map-service.js'
import { readPublishedTenantScripts } from '../scripts/published-functions.js'
import { createRespondentBootstrap, lockedRuntimeBundles, respondentPresentation } from './bootstrap.js'
import { withRespondentSession } from './session-access.js'
import type { StoredRespondent } from './session-access.js'
import { readSavedRespondentDraft } from './session-draft-storage.js'
import type { DraftKeys } from './session-draft-storage.js'

interface RespondentReadDependencies {
  readonly database: DatabasePools
  readonly analyticsAvailable?: boolean
  readonly maps?: MapService | undefined
  readonly kernel: Pick<WrongformKernel, 'hooks' | 'listClientBundles' | 'registries' | 'requests'>
  readonly draftKeys?: DraftKeys
  readonly content?: Pick<TenantContentRouter, 'read' | 'write'>
}

const sessionPath = '/api/public/v1/sessions/{id}'
const idParameter = { in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema } as const
const responses = {
  200: { description: 'Pinned form, settings and saved draft', schema: respondentBootstrapSchema },
  401: { description: 'Missing, expired or invalid form session credential' }, 410: { description: 'Closed form link' },
}

async function bootstrapResponse({ database, kernel, content, maps, analyticsAvailable = false }: RespondentReadDependencies, requestId: string, {
  respondent, draft, scripts,
}: {
  readonly respondent: StoredRespondent
  readonly draft: RespondentDraft | undefined
  readonly scripts: Awaited<ReturnType<typeof readPublishedTenantScripts>>
}) {
  const { tenantId } = respondent.link
  const [presentation, bundles] = await Promise.all([
    respondentPresentation(database, tenantId, respondent.form.id, content), kernel.listClientBundles(tenantId),
  ])
  const plugins = lockedRuntimeBundles(bundles, respondent.form.pluginLock)
  const bootstrap = await createRespondentBootstrap(respondent, { ...presentation, requestId, plugins, kernel,
    verified: respondent.verified, scripts, analyticsAvailable, maps, ...(draft && { draft }) })
  return jsonResponse(bootstrap, 200, { 'Cache-Control': 'no-store' })
}

export function createRespondentReadRoute(deps: RespondentReadDependencies): HttpRoute {
  const { database, kernel, draftKeys, content } = deps
  return {
    path: sessionPath, method: 'get', operationId: 'readRespondentSession', summary: 'Reopen a form session',
    parameters: [idParameter], responses,
    async handler({ request, params, requestId, customDomain }) {
      const sessionId = respondentSessionIdSchema.parse(params.id)
      const { now } = kernel.requests.require()
      const prepared = await withRespondentSession(database, sessionId, request.headers.get('authorization'), now, customDomain?.tenantId,
        async (tx, respondent, _linkAtLimit, authority) => ({
          respondent, draft: await readSavedRespondentDraft(tx, respondent, now, draftKeys, authority),
          scripts: await readPublishedTenantScripts(tx, respondent.link.tenantId, respondent.scriptLock),
        }), { ...(draftKeys && { contactKeys: draftKeys }), ...(content && { content }) })
      return bootstrapResponse(deps, requestId, prepared)
    },
  }
}

export function createRespondentLocaleRoute(deps: RespondentReadDependencies): HttpRoute {
  const { database, kernel, draftKeys, content } = deps
  return jsonBodyRoute({
    path: '/api/public/v1/sessions/{id}/locale', method: 'patch', operationId: 'setRespondentLocale', summary: 'Select a published form language',
    parameters: [idParameter], body: respondentLocaleSchema, maxBodyBytes: 2_048,
    responses: { ...responses, 422: { description: 'Language is outside the pinned publication' } },
  }, async ({ request, params, requestId, customDomain }, input) => {
    const id = respondentSessionIdSchema.parse(params.id)
    const { now } = kernel.requests.require()
    const prepared = await withRespondentSession(database, id, request.headers.get('authorization'), now, customDomain?.tenantId,
      async (tx, current, _linkAtLimit, authority) => {
        const requested = input.locale.toLowerCase()
        const locale = current.form.schema.settings.locales.find(candidate => candidate.toLowerCase() === requested)
        if (!locale) throw new WfError('validation.respondent_locale', 'The language is not part of this published form')
        const { tenantId } = current.link
        if (locale !== current.session.locale) await tx.query(
          'UPDATE core.respondent_sessions SET locale = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, id, locale],
        )
        return {
          respondent: { ...current, session: { ...current.session, locale } },
          draft: await readSavedRespondentDraft(tx, current, now, draftKeys, authority),
          scripts: await readPublishedTenantScripts(tx, tenantId, current.scriptLock),
        }
      }, { ...(draftKeys && { contactKeys: draftKeys }), ...(content && { content }) })
    return bootstrapResponse(deps, requestId, prepared)
  })
}
