import { createOpaqueToken, digestOpaqueToken, resolveInstallationPublicUrl, WfError } from '@wrongform/kernel'
import type { DatabasePools, WrongformKernel, WrongformKernelOptions } from '@wrongform/kernel'
import { redeemRespondentResumeSchema, requestRespondentResumeSchema, respondentSessionIdSchema, startedRespondentSchema } from '../../api/schemas/respondent.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { readPublishedTenantSources } from '../scripts/published-functions.js'
import { createRespondentBootstrap, lockedRuntimeBundles, respondentPresentation } from './bootstrap.js'
import { locateRespondentResume, unavailableRespondentSession, withRespondentResume, withRespondentSession } from './session-access.js'
import { hasSavedRespondentDraft, readSavedRespondentDraft } from './session-draft-storage.js'
import type { DraftKeys } from './session-draft-storage.js'

const hourMs = 3_600_000
const noStore = { 'Cache-Control': 'no-store' }

interface ResumeDelivery {
  readonly notify: NonNullable<WrongformKernelOptions['platformNotify']>
  ready(): Promise<boolean>
}

export function createRespondentResumeRoutes({ database, kernel, publicUrl, delivery, draftKeys }: {
  readonly database: DatabasePools
  readonly kernel: Pick<WrongformKernel, 'hooks' | 'listClientBundles' | 'registries' | 'requests'>
  readonly publicUrl: string
  readonly delivery?: ResumeDelivery
  readonly draftKeys?: DraftKeys
}): readonly HttpRoute[] {
  const fallbackOrigin = new URL(publicUrl)
  return [jsonBodyRoute({
    path: '/api/public/v1/sessions/{id}/resume-link', method: 'post', operationId: 'sendRespondentResumeLink', summary: 'Email a link to a saved form draft',
    parameters: [{ in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema }],
    body: requestRespondentResumeSchema, maxBodyBytes: 2_048,
    rateLimit: ({ clientIp }) => ({ namespace: 'respondent-resume-mail-ip', subject: clientIp ?? 'unavailable', limit: 30, windowMs: hourMs }),
    responses: {
      204: { description: 'Resume email handed to the delivery channel' }, 401: { description: 'Invalid form session credential' },
      409: { description: 'No draft has been saved' }, 410: { description: 'Closed form link' }, 422: { description: 'Email continuation is disabled' },
      429: { description: 'Too many requests' }, 503: { description: 'Email delivery is unavailable' },
    },
  }, async ({ request, params, consumeRateLimit, customDomain }, { email }) => {
    const id = respondentSessionIdSchema.parse(params.id)
    const { now } = kernel.requests.require()
    const token = createOpaqueToken()
    const digest = digestOpaqueToken(token)
    const deliveryUnavailable = () => new WfError('plugin.unavailable', 'Resume email delivery is unavailable')
    const { tenantId, message, notify } = await withRespondentSession(database, id, request.headers.get('authorization'), now, customDomain?.tenantId, async (tx, respondent) => {
      const { enabled, emailLink } = respondent.form.schema.settings.saveAndResume
      if (!enabled || !emailLink) throw new WfError('validation.respondent_resume_disabled', 'Email continuation is disabled for this form')
      const { tenantId } = respondent.link
      if (!await hasSavedRespondentDraft(tx, respondent, now)) {
        throw new WfError('conflict.respondent_draft_missing', 'Save the draft before sending a resume link')
      }
      if (!delivery || !await delivery.ready()) throw deliveryUnavailable()
      await consumeRateLimit({ namespace: 'respondent-resume-mail-session', subject: id, limit: 3, windowMs: hourMs })
      await consumeRateLimit({ namespace: 'respondent-resume-mail-recipient', subject: email.toLowerCase(), limit: 3, windowMs: hourMs })
      const origin = await resolveInstallationPublicUrl(tx, fallbackOrigin)
      const url = new URL('/r/' + token, origin).href
      await tx.query('UPDATE core.respondent_sessions SET resume_token_hash = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, id, digest])
      return { tenantId, notify: delivery.notify, message: { to: email, locale: respondent.session.locale, template: 'form-resume', data: { url } } }
    }, { includeContacts: false })
    try {
      await notify.send(message)
    } catch {
      await database.withTenant(tenantId, tx => tx.query(`
        UPDATE core.respondent_sessions SET resume_token_hash = NULL
        WHERE tenant_id = $1 AND id = $2 AND resume_token_hash = $3
      `, [tenantId, id, digest]))
      throw deliveryUnavailable()
    }
    return new Response(null, { status: 204, headers: noStore })
  }), jsonBodyRoute({
    path: '/api/public/v1/sessions/resume', method: 'post', operationId: 'redeemRespondentResumeLink', summary: 'Reopen a saved draft using its email link',
    body: redeemRespondentResumeSchema, maxBodyBytes: 2_048,
    rateLimit: ({ clientIp }) => ({ namespace: 'respondent-resume-redeem-ip', subject: clientIp ?? 'unavailable', limit: 30, windowMs: 600_000 }),
    responses: {
      200: { description: 'Rotated credential and saved form draft', schema: startedRespondentSchema },
      401: { description: 'Invalid, used or expired resume credential' },
      410: { description: 'Closed form link' }, 429: { description: 'Too many requests' },
    },
  }, async ({ requestId }, { token }) => {
    const { now } = kernel.requests.require()
    const digest = digestOpaqueToken(token)
    const identity = await locateRespondentResume(database, digest, now)
    if (!identity) return unavailableRespondentSession()
    const { tenantId, formId, id } = identity
    const [presentation, bundles] = await Promise.all([
      respondentPresentation(database, tenantId, formId), kernel.listClientBundles(tenantId),
    ])
    const response = await withRespondentResume(database, identity, digest, now, async (tx, respondent) => {
      const { enabled, emailLink } = respondent.form.schema.settings.saveAndResume
      const draft = enabled && emailLink ? await readSavedRespondentDraft(tx, respondent, now, draftKeys) : undefined
      if (!draft) return unavailableRespondentSession()
      const plugins = lockedRuntimeBundles(bundles, respondent.form.pluginLock)
      const tenantScripts = await readPublishedTenantSources(tx, tenantId, respondent.scriptLock)
      const bootstrap = await createRespondentBootstrap(respondent, { ...presentation, requestId, plugins, kernel,
        verified: respondent.verified, draft, tenantScripts })
      const sessionToken = id + '.' + createOpaqueToken()
      await tx.query(`
        UPDATE core.respondent_sessions SET token_hash = $3, resume_token_hash = NULL, last_seen_at = GREATEST(last_seen_at, $4)
        WHERE tenant_id = $1 AND id = $2
      `, [tenantId, id, digestOpaqueToken(sessionToken), now])
      return { sessionToken, bootstrap }
    }, draftKeys && { contactKeys: draftKeys })
    return jsonResponse(response, 200, noStore)
  })]
}
