import { v } from '@oxog/vld'
import { digestOpaqueToken, WfError } from '@wrongform/kernel'
import type { DatabasePools, RequestContextStore, TenantContentRouter } from '@wrongform/kernel'
import { respondentResumeTokenSchema } from '../../api/schemas/respondent.js'
import { renderRuntimeResumeUnavailable } from '../../http/runtime-html.js'
import type { RuntimeSpa } from '../../http/runtime-spa.js'
import type { HttpRoute } from '../../http/route.js'
import { hasPublishedTenantScripts, readPublishedTenantScripts } from '../scripts/published-functions.js'
import { locateRespondentResume, respondentResumeLocator, withRespondentResume } from './session-access.js'
import { hasSavedRespondentDraft } from './session-draft-storage.js'

export function createRuntimeResumeRoutes({ database, requests, runtime, content }: {
  readonly database: DatabasePools
  readonly requests: RequestContextStore
  readonly runtime?: RuntimeSpa
  readonly content?: Pick<TenantContentRouter, 'write'>
}): readonly HttpRoute[] {
  return [{
    path: '/r/{token}', method: 'get', operationId: 'openRespondentResumeLink', summary: 'Show the draft resume confirmation page',
    scriptPolicy: 'published-form',
    parameters: [{ in: 'path', name: 'token', required: true, schema: v.string() }],
    responses: {
      200: { description: 'Draft resume confirmation' }, 404: { description: 'Unknown, used or expired link' },
      410: { description: 'Closed form link' }, 503: { description: 'Respondent application unavailable' },
    },
    async handler(event) {
      const token = respondentResumeTokenSchema.safeParse(event.params.token)
      if (!token.success) return renderRuntimeResumeUnavailable(event, 404)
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
        return runtime.renderResume(event, prepared.respondent)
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
              if (available) return runtime.renderResumeRecovery(event)
            } catch (recoveryError) {
              if (!(recoveryError instanceof WfError) || !['auth.unauthenticated', 'link.closed'].includes(recoveryError.code)) throw recoveryError
            }
            return renderRuntimeResumeUnavailable(event, 404)
          }
        }
        throw error
      }
    },
  }, {
    path: '/r', method: 'get', operationId: 'openRespondentResumeWithoutLink', summary: 'Show the resume link unavailable page',
    responses: { 404: { description: 'Resume credential missing' } },
    handler: event => renderRuntimeResumeUnavailable(event, 404),
  }]
}
