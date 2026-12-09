import { v } from '@oxog/vld'
import { opaqueTokenSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, RequestContextStore, TenantContentRouter } from '@wrongform/kernel'
import { renderRuntimeResumeUnavailable } from '../../http/runtime-html.js'
import type { RuntimeSpa } from '../../http/runtime-spa.js'
import type { HttpRoute } from '../../http/route.js'
import { hasPublishedTenantScripts, readPublishedTenantScripts } from '../scripts/published-functions.js'
import { locateRespondentResume, withRespondentResume } from './session-access.js'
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
      const token = opaqueTokenSchema.safeParse(event.params.token)
      if (!token.success) return renderRuntimeResumeUnavailable(event, 404)
      const now = requests.require().now
      const proof = await locateRespondentResume(database, token.data, now, content !== undefined)
      if (!proof) return renderRuntimeResumeUnavailable(event, 404)
      try {
        const prepared = await withRespondentResume(database, proof, now, async (tx, respondent) => {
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
          if (error.code === 'auth.unauthenticated') return renderRuntimeResumeUnavailable(event, 404)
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
