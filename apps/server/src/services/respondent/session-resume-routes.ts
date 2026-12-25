import { v } from '@oxog/vld'
import { createOpaqueToken, decryptRespondentResumeRecipient, digestOpaqueToken, encryptRespondentResumeRecipient, resolveInstallationPublicUrl, WfError } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor, TenantContentRouter, WrongformKernel, WrongformKernelOptions } from '@wrongform/kernel'
import { redeemRespondentResumeSchema, refreshRespondentResumeSchema, requestRespondentResumeSchema, respondentSessionIdSchema, startedRespondentSchema } from '../../api/schemas/respondent.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import type { MapService } from '../maps/map-service.js'
import { readPublishedTenantScripts } from '../scripts/published-functions.js'
import { createRespondentBootstrap, lockedRuntimeBundles, readRespondentPresentation } from './bootstrap.js'
import { clearRespondentResumeLocation, locateRespondentResume, respondentResumeRouteDigest, unavailableRespondentSession,
  withRespondentResume, withRespondentSession, writeRespondentResumeLocation } from './session-access.js'
import { hasSavedRespondentDraft, readSavedRespondentDraft } from './session-draft-storage.js'
import type { DraftKeys } from './session-draft-storage.js'

const hourMs = 3_600_000
const noStore = { 'Cache-Control': 'no-store' }
const ready = () => new Response(null, { status: 204, headers: noStore })
const unavailableDelivery = () => new WfError('plugin.unavailable', 'Resume email delivery is unavailable')
const recipientRow = v.strictObject({
  recipient: v.custom<Uint8Array>(bytes => bytes instanceof Uint8Array),
  version: v.number().int().positive(),
})

interface ResumeDelivery {
  readonly notify: NonNullable<WrongformKernelOptions['platformNotify']>
  ready(): Promise<boolean>
}

export function createRespondentResumeRoutes({ database, kernel, publicUrl, delivery, draftKeys, content, maps, analyticsAvailable = false }: {
  readonly database: DatabasePools
  readonly analyticsAvailable?: boolean
  readonly maps?: MapService | undefined
  readonly kernel: Pick<WrongformKernel, 'hooks' | 'listClientBundles' | 'registries' | 'requests'>
  readonly publicUrl: string
  readonly delivery?: ResumeDelivery
  readonly draftKeys?: DraftKeys
  readonly content?: Pick<TenantContentRouter, 'write'>
}): readonly HttpRoute[] {
  const fallbackOrigin = new URL(publicUrl)

  async function send(tenantId: string, id: string, digest: string, message: Parameters<ResumeDelivery['notify']['send']>[0],
    notify: ResumeDelivery['notify'], initialRoute?: string) {
    try {
      await notify.send(message)
    } catch {
      const clearFailedDelivery = async (tx: SqlExecutor, authority: SqlExecutor) => {
        const [cleared] = await tx.query(`
          UPDATE core.respondent_sessions SET resume_token_hash = NULL, resume_expires_at = NULL,
            resume_locator_hash = CASE WHEN $4::boolean THEN NULL ELSE resume_locator_hash END,
            resume_recipient_ciphertext = CASE WHEN $4::boolean THEN NULL ELSE resume_recipient_ciphertext END,
            resume_key_version = CASE WHEN $4::boolean THEN NULL ELSE resume_key_version END
          WHERE tenant_id = $1 AND id = $2 AND resume_token_hash = $3
          RETURNING id
        `, [tenantId, id, digest, initialRoute !== undefined])
        if (cleared && initialRoute) await clearRespondentResumeLocation(authority, { id, tenantId }, initialRoute)
      }
      await database.withTenant(tenantId, authority => content
        ? content.write(tenantId, authority, tx => clearFailedDelivery(tx, authority))
        : clearFailedDelivery(authority, authority))
      throw unavailableDelivery()
    }
    return ready()
  }

  async function emailLimits(consume: HttpRequest['consumeRateLimit'], id: string, email: string) {
    await consume({ namespace: 'respondent-resume-mail-session', subject: id, limit: 3, windowMs: hourMs })
    await consume({ namespace: 'respondent-resume-mail-recipient', subject: email.toLowerCase(), limit: 3, windowMs: hourMs })
  }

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
    const locator = createOpaqueToken()
    const token = locator + '.' + createOpaqueToken()
    const digest = digestOpaqueToken(token)
    const routeDigest = respondentResumeRouteDigest(locator)
    const { tenantId, message, notify } = await withRespondentSession(database, id, request.headers.get('authorization'), now, customDomain?.tenantId, async (tx, respondent, _linkAtLimit, authority) => {
      const { enabled, emailLink } = respondent.form.schema.settings.saveAndResume
      if (!enabled || !emailLink) throw new WfError('validation.respondent_resume_disabled', 'Email continuation is disabled for this form')
      const { tenantId } = respondent.link
      if (!await hasSavedRespondentDraft(tx, respondent, now)) {
        throw new WfError('conflict.respondent_draft_missing', 'Save the draft before sending a resume link')
      }
      if (!delivery || !draftKeys || !await delivery.ready()) throw unavailableDelivery()
      await emailLimits(consumeRateLimit, id, email)
      const origin = await resolveInstallationPublicUrl(authority, fallbackOrigin)
      const url = new URL('/r/review#' + token, origin).href
      const { key, version } = await draftKeys.current(authority, tenantId, tx === authority ? undefined : { create: false })
      try {
        const ciphertext = encryptRespondentResumeRecipient(key, { tenantId, sessionId: id, formVersionId: respondent.form.versionId, version }, email)
        await tx.query(`UPDATE core.respondent_sessions SET resume_token_hash = $3, resume_locator_hash = $4,
          resume_expires_at = LEAST(expires_at, clock_timestamp() + interval '10 minutes'),
          resume_recipient_ciphertext = $5, resume_key_version = $6
          WHERE tenant_id = $1 AND id = $2`, [tenantId, id, digest, digestOpaqueToken(locator), ciphertext, version])
      } finally { key.fill(0) }
      await writeRespondentResumeLocation(authority, { id, tenantId }, routeDigest)
      return { tenantId, notify: delivery.notify, message: { to: email, locale: respondent.session.locale, template: 'form-resume', data: { url } } }
    }, { includeContacts: false, ...(content && { content }) })
    return send(tenantId, id, digest, message, notify, routeDigest)
  }), jsonBodyRoute({
    path: '/api/public/v1/sessions/resume/refresh', method: 'post', operationId: 'refreshRespondentResumeLink',
    summary: 'Request another authorization for a saved form draft',
    body: refreshRespondentResumeSchema, maxBodyBytes: 2_048,
    rateLimit: ({ clientIp }) => ({ namespace: 'respondent-resume-mail-ip', subject: clientIp ?? 'unavailable', limit: 30, windowMs: hourMs }),
    responses: { 204: { description: 'Recovery request accepted' }, 429: { description: 'Too many requests' },
      503: { description: 'Email delivery is unavailable' } },
  }, async ({ consumeRateLimit }, { locator }) => {
    const { now } = kernel.requests.require()
    const proof = await locateRespondentResume(database, locator)
    if (!proof) return ready()
    const { tenantId, id } = proof
    const token = locator + '.' + createOpaqueToken()
    const digest = digestOpaqueToken(token)
    const prepared = await withRespondentResume(database, proof, 'recovery', now, async (tx, respondent, authority) => {
      const { enabled, emailLink } = respondent.form.schema.settings.saveAndResume
      if (!enabled || !emailLink || !await hasSavedRespondentDraft(tx, respondent, now)) return
      const [row] = await tx.query(`SELECT resume_recipient_ciphertext AS recipient, resume_key_version AS version
        FROM core.respondent_sessions WHERE tenant_id = $1 AND id = $2
          AND (resume_expires_at IS NULL OR resume_expires_at <= clock_timestamp())`, [tenantId, id])
      if (!row) return
      if (!delivery || !draftKeys || !await delivery.ready()) throw unavailableDelivery()
      const { recipient, version } = recipientRow.parse(row)
      const { key } = await draftKeys.forVersion(authority, tenantId, version)
      let email: string
      try { email = decryptRespondentResumeRecipient(key, { tenantId, sessionId: id, formVersionId: respondent.form.versionId, version }, recipient) }
      finally { key.fill(0) }
      await emailLimits(consumeRateLimit, id, email)
      const origin = await resolveInstallationPublicUrl(authority, fallbackOrigin)
      await tx.query(`UPDATE core.respondent_sessions SET resume_token_hash = $3,
        resume_expires_at = LEAST(expires_at, clock_timestamp() + interval '10 minutes')
        WHERE tenant_id = $1 AND id = $2`, [tenantId, id, digest])
      return { notify: delivery.notify, message: { to: email, locale: respondent.session.locale, template: 'form-resume',
        data: { url: new URL('/r/review#' + token, origin).href } } }
    }, { includeContacts: false, ...(content && { content }) }).catch((error: unknown) => {
      if (error instanceof WfError && (error.code === 'auth.unauthenticated' || error.code === 'link.closed')) return
      throw error
    })
    return prepared ? send(tenantId, id, digest, prepared.message, prepared.notify) : ready()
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
    const proof = await locateRespondentResume(database, token)
    if (!proof) return unavailableRespondentSession()
    const { tenantId, id } = proof
    const bundles = await kernel.listClientBundles(tenantId)
    const response = await withRespondentResume(database, proof, 'resume', now, async (tx, respondent, authority) => {
      const { enabled, emailLink } = respondent.form.schema.settings.saveAndResume
      const draft = enabled && emailLink ? await readSavedRespondentDraft(tx, respondent, now, draftKeys, authority) : undefined
      if (!draft) return unavailableRespondentSession()
      const presentation = await readRespondentPresentation(tx, authority, tenantId, respondent.form.id)
      const plugins = lockedRuntimeBundles(bundles, respondent.form.pluginLock)
      const scripts = await readPublishedTenantScripts(tx, tenantId, respondent.scriptLock)
      const bootstrap = await createRespondentBootstrap(respondent, { ...presentation, requestId, plugins, kernel,
        verified: respondent.verified, draft, scripts, analyticsAvailable, maps })
      const sessionToken = id + '.' + createOpaqueToken()
      const [rotated] = await tx.query(`
        UPDATE core.respondent_sessions SET token_hash = $3, resume_token_hash = NULL, resume_expires_at = NULL,
          last_seen_at = GREATEST(last_seen_at, $4)
        WHERE tenant_id = $1 AND id = $2 AND resume_expires_at > clock_timestamp() AND expires_at > clock_timestamp()
        RETURNING id
      `, [tenantId, id, digestOpaqueToken(sessionToken), now])
      if (!rotated) return unavailableRespondentSession()
      return { sessionToken, bootstrap }
    }, { ...(draftKeys && { contactKeys: draftKeys }), ...(content && { content }) })
    return jsonResponse(response, 200, noStore)
  })]
}
