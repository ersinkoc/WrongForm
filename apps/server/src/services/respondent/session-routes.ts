import { WfError } from '@wrongform/kernel'
import type { DatabasePools, FormProofFactory, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { startedRespondentSchema, startRespondentSchema } from '../../api/schemas/respondent.js'
import type { RespondentBootstrap } from '../../api/schemas/respondent.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { identifyAccessLink, readRuntimeContent, resolveIdentifiedAccessLink } from '../links/access-link.js'
import type { AccessLinkResolution } from '../links/access-link.js'
import type { MapService } from '../maps/map-service.js'
import { readPublishedTenantScripts } from '../scripts/published-functions.js'
import { createRespondentBootstrap, lockedRuntimeBundles, respondentPresentation } from './bootstrap.js'
import { expectedRespondentVersion } from './pow-routes.js'
import { startRespondentSession } from './session-start.js'
import type { RespondentStart } from './session-start.js'

const windowMs = 10 * 60 * 1_000

function unavailable(result: Exclude<AccessLinkResolution | RespondentStart, { kind: 'open' | 'started' }>): never {
  if (result.kind === 'version_changed') throw new WfError('conflict.form_version', 'The form changed. Open the link again.')
  if (result.kind === 'closed') throw new WfError('link.closed', 'The form is not accepting responses from this link')
  throw new WfError('link.not_found', 'The link was not found')
}

export function createRespondentStartRoute({ database, kernel, proof, content, maps, analyticsAvailable = false }: {
  readonly database: DatabasePools
  readonly analyticsAvailable?: boolean
  readonly maps?: MapService | undefined
  readonly kernel: Pick<WrongformKernel, 'hooks' | 'listClientBundles' | 'registries' | 'requests'>
  readonly proof?: ReturnType<FormProofFactory>
  readonly content?: Pick<TenantContentRouter, 'read' | 'write'>
}): HttpRoute {
  return jsonBodyRoute({
    path: '/api/public/v1/sessions', method: 'post', operationId: 'startRespondentSession', summary: 'Start a form session',
    body: startRespondentSchema, maxBodyBytes: 65_536,
    parameters: [expectedRespondentVersion],
    rateLimit: ({ clientIp }) => ({ namespace: 'respondent-start-ip', subject: clientIp ?? 'unavailable', limit: 30, windowMs }),
    responses: {
      201: { description: 'First credential and published form bootstrap', schema: startedRespondentSchema },
      404: { description: 'Unknown form link' }, 409: { description: 'Publication changed' },
      410: { description: 'Closed form link' }, 422: { description: 'Proof required or no longer valid' }, 429: { description: 'Too many requests' },
    },
  }, async (event, input) => {
    const requestContext = kernel.requests.require()
    const { now } = requestContext
    const location = await identifyAccessLink(database, input.link, event.customDomain?.tenantId, content)
    if (!location) return unavailable({ kind: 'not_found' })
    const { tenantId, linkId } = location
    await event.consumeRateLimit({ namespace: 'respondent-start-link', subject: linkId, limit: 600, windowMs })
    const open = await readRuntimeContent(database, tenantId, content, tx => resolveIdentifiedAccessLink(tx, location, now))
    if (open.kind !== 'open') return unavailable(open)
    const expected = event.request.headers.get('x-wf-form-version')
    if (expected !== null && open.form.versionId !== expected) return unavailable({ kind: 'version_changed' })
    const userAgent = event.request.headers.get('user-agent')?.slice(0, 512)
    await kernel.hooks.run('session.beforeStart', {
      link: { id: linkId, formId: open.form.id, kind: open.link.kind },
      request: { ip: event.clientIp ?? 'unavailable', ...(userAgent && { userAgent }) },
    }, { tenantId, requestId: event.requestId })
    const level = open.form.schema.settings.antiAbuse.pow
    if (level !== 'off') {
      if (!proof) throw new WfError('plugin.unavailable', 'Form proof-of-work is unavailable')
      if (!input.pow) throw new WfError('validation.pow_required', 'A proof challenge is required for this form')
      const solution = input.pow
      const verified = await kernel.requests.run({ ...requestContext, tenantId },
        () => proof.verify({ tenantId, linkId, versionId: open.form.versionId, level }, solution, now))
      if (!verified) throw new WfError('validation.pow_invalid', 'The proof has expired, is invalid or was already used')
    }
    const [presentation, bundles] = await Promise.all([
      respondentPresentation(database, tenantId, open.form.id, content), kernel.listClientBundles(tenantId),
    ])
    const plugins = lockedRuntimeBundles(bundles, open.form.pluginLock)
    let bootstrap: RespondentBootstrap | undefined
    const started = await startRespondentSession({
      database, location, expectedVersionId: open.form.versionId, now, requestedLocale: input.locale ?? null,
      acceptLanguage: event.request.headers.get('accept-language'), urlPrefill: input.prefill ?? {},
      userAgent: userAgent ?? null, ...(content && { content }),
      async prepare(respondent, tx) {
        const scripts = await readPublishedTenantScripts(tx, tenantId, respondent.scriptLock)
        bootstrap = await createRespondentBootstrap(respondent, { ...presentation, plugins, kernel, requestId: event.requestId, scripts, analyticsAvailable, maps })
      },
    })
    if (started.kind !== 'started') return unavailable(started)
    if (!bootstrap) throw new WfError('internal.bootstrap', 'The respondent bootstrap is missing')
    return jsonResponse({ sessionToken: started.token, bootstrap }, 201, { 'Cache-Control': 'no-store' })
  })
}
