import { v } from '@oxog/vld'
import { digestOpaqueToken, opaqueTokenSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, RequestContextStore } from '@wrongform/kernel'
import { renderRuntimeResumeUnavailable } from '../../http/runtime-html.js'
import type { RuntimeSpa } from '../../http/runtime-spa.js'
import type { HttpRoute } from '../../http/route.js'
import { readPublishedTenantSources } from '../scripts/published-functions.js'
import { locateRespondentResume, readSavedRespondentDraft, withRespondentResume } from './session-access.js'

export function createRuntimeResumeRoutes({ database, requests, runtime }: {
  readonly database: DatabasePools
  readonly requests: RequestContextStore
  readonly runtime?: RuntimeSpa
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
      const digest = digestOpaqueToken(token.data)
      const identity = await locateRespondentResume(database, digest, now)
      if (!identity) return renderRuntimeResumeUnavailable(event, 404)
      try {
        const prepared = await withRespondentResume(database, identity, digest, now, async (tx, respondent) => {
          const { enabled, emailLink } = respondent.form.schema.settings.saveAndResume
          const draft = enabled && emailLink ? await readSavedRespondentDraft(tx, identity.tenantId, identity.id, now) : undefined
          if (!draft) return
          const scripts = runtime && event.allowPublishedWasm
            ? await readPublishedTenantSources(tx, identity.tenantId, respondent.scriptLock) : []
          return { respondent, hasScripts: scripts.length > 0 }
        })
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
