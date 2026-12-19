import { v } from '@oxog/vld'
import { digestOpaqueToken, WfError } from '@wrongform/kernel'
import type { DatabasePools, RequestContextStore, TenantContentRouter } from '@wrongform/kernel'
import { respondentResumeTokenSchema } from '../../api/schemas/respondent.js'
import { invalidFormResponse, readSameOriginFormProof } from '../../http/form-proof.js'
import { renderRuntimeResumeUnavailable } from '../../http/runtime-html.js'
import type { RuntimeSpa } from '../../http/runtime-spa.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { hasPublishedTenantScripts, readPublishedTenantScripts } from '../scripts/published-functions.js'
import { locateRespondentResume, respondentResumeLocator, withRespondentResume } from './session-access.js'
import { hasSavedRespondentDraft } from './session-draft-storage.js'

export function createRuntimeResumeRoutes({ database, requests, runtime, content }: {
  readonly database: DatabasePools
  readonly requests: RequestContextStore
  readonly runtime?: RuntimeSpa
  readonly content?: Pick<TenantContentRouter, 'write'>
}): readonly HttpRoute[] {
  async function prepare(event: HttpRequest, raw: unknown, fromPost = false) {
    const token = respondentResumeTokenSchema.safeParse(raw)
    if (!token.success || (fromPost && !token.data.includes('.'))) return renderRuntimeResumeUnavailable(event, 404)
    const now = requests.require().now
    const proof = await locateRespondentResume(database, token.data)
    if (!proof) return renderRuntimeResumeUnavailable(event, 404)
    try {
      const prepared = await withRespondentResume(database, proof, 'resume', now, async (tx, respondent) => {
        const { enabled, emailLink } = respondent.form.schema.settings.saveAndResume
        if (!enabled || !emailLink || !await hasSavedRespondentDraft(tx, respondent, now)) return
        const scripts = runtime && event.allowPublishedWasm
          ? await readPublishedTenantScripts(tx, proof.tenantId, respondent.scriptLock) : undefined
        return { respondent, hasScripts: scripts !== undefined && hasPublishedTenantScripts(scripts) }
      }, { includeContacts: false, ...(content && { content }) })
      if (!prepared) return renderRuntimeResumeUnavailable(event, 404)
      if (!runtime) return renderRuntimeResumeUnavailable(event, 503)
      if (prepared.hasScripts) event.allowPublishedWasm?.()
      return runtime.renderResume(event, prepared.respondent, fromPost ? token.data : undefined)
    } catch (error) {
      if (error instanceof WfError) {
        if (error.code === 'link.closed') return renderRuntimeResumeUnavailable(event, 410)
        if (error.code === 'auth.unauthenticated') {
          if (!runtime) return renderRuntimeResumeUnavailable(event, 503)
          const locator = respondentResumeLocator(token.data)
          try {
            const available = await withRespondentResume(database, { ...proof, digest: digestOpaqueToken(locator) }, 'recovery', now,
              async (tx, respondent) => {
                const { enabled, emailLink } = respondent.form.schema.settings.saveAndResume
                return enabled && emailLink && await hasSavedRespondentDraft(tx, respondent, now)
              }, { includeContacts: false, ...(content && { content }) })
            if (available) return runtime.renderResumeRecovery(event, fromPost ? locator : undefined)
          } catch (recoveryError) {
            if (!(recoveryError instanceof WfError) || !['auth.unauthenticated', 'link.closed'].includes(recoveryError.code)) throw recoveryError
          }
          return renderRuntimeResumeUnavailable(event, 404)
        }
      }
      throw error
    }
  }

  const documentResponses = {
    200: { description: 'Original draft document or recovery view' },
    404: { description: 'Resume link unavailable' },
    410: { description: 'Closed form link' },
    503: { description: 'Respondent application unavailable' },
  }
  return [{
    path: '/r/review', method: 'get', operationId: 'reviewRespondentResumeLink', summary: 'Show the draft resume confirmation page',
    responses: { 200: { description: 'Draft resume confirmation' }, 503: documentResponses[503] },
    handler: event => runtime ? runtime.renderResumeReview(event) : renderRuntimeResumeUnavailable(event, 503),
  }, {
    path: '/r/continue', method: 'post', operationId: 'openRespondentResumeDocument', summary: 'Open the authorized draft document',
    scriptPolicy: 'published-form',
    rateLimit: ({ clientIp }) => ({ namespace: 'respondent-resume-open-ip', subject: clientIp ?? 'unavailable', limit: 30, windowMs: 600_000 }),
    responses: { ...documentResponses, 400: invalidFormResponse, 429: { description: 'Too many requests' } },
    handler: async event => prepare(event, await readSameOriginFormProof(event), true),
  }, {
    path: '/r/{token}', method: 'get', operationId: 'openRespondentResumeLink', summary: 'Show the legacy draft resume confirmation page',
    scriptPolicy: 'published-form',
    parameters: [{ in: 'path', name: 'token', required: true, schema: v.string() }],
    responses: documentResponses,
    handler: event => prepare(event, event.params.token),
  }, {
    path: '/r', method: 'get', operationId: 'openRespondentResumeWithoutLink', summary: 'Show the resume link unavailable page',
    responses: { 404: { description: 'Resume credential missing' } },
    handler: event => renderRuntimeResumeUnavailable(event, 404),
  }]
}
