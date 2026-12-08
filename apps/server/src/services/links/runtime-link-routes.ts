import { v } from '@oxog/vld'
import type { DatabasePools, RequestContextStore, TenantContentReader } from '@wrongform/kernel'
import { renderRuntimeLink } from '../../http/runtime-html.js'
import type { RuntimeSpa } from '../../http/runtime-spa.js'
import type { HttpParameter, HttpRequest, HttpRoute } from '../../http/route.js'
import { hasPublishedTenantScripts, readPublishedTenantScripts } from '../scripts/published-functions.js'
import { readRuntimeContent, resolveAccessLink } from './access-link.js'
import { readPublishedEmbed } from './published-embed.js'

const pathParameter = (name: string): HttpParameter => ({ in: 'path', name, required: true, schema: v.string() })
const responses = {
  200: { description: 'Published form' }, 404: { description: 'Unknown form link' }, 410: { description: 'Closed form link' },
  503: { description: 'The organization database is unavailable' },
}

export function createRuntimeLinkRoutes({ database, requests, runtime, content }: {
  readonly database: DatabasePools
  readonly requests: RequestContextStore
  readonly runtime?: RuntimeSpa
  readonly content?: Pick<TenantContentReader, 'read'>
}): readonly HttpRoute[] {
  async function render(event: HttpRequest, locator: unknown) {
    const result = await resolveAccessLink(database, locator, requests.require().now, event.customDomain?.tenantId, content)
    if (!runtime || result.kind !== 'open') return renderRuntimeLink(event, result)
    const embed = result.link.kind === 'public' && event.setPublishedFramePolicy
      ? readPublishedEmbed(event.request, result.form.schema.settings.embed?.allowedOrigins)
      : undefined
    if (embed) event.setPublishedFramePolicy?.(embed.policy)
    if (result.scriptLock && event.allowPublishedWasm) {
      const { tenantId } = result.link
      const scripts = await readRuntimeContent(database, tenantId, content, tx => readPublishedTenantScripts(tx, tenantId, result.scriptLock))
      if (hasPublishedTenantScripts(scripts)) event.allowPublishedWasm()
    }
    return runtime.render(event, result, embed?.parent)
  }
  return [{
    path: '/f/{tenantSlug}/{slug}', method: 'get', operationId: 'openPublicFormLink', summary: 'Open a public form link',
    framePolicy: 'published-form', scriptPolicy: 'published-form',
    parameters: [pathParameter('tenantSlug'), pathParameter('slug')], responses,
    async handler(event) {
      const { slug, tenantSlug } = event.params
      return render(event, { slug, tenantSlug })
    },
  }, {
    path: '/l/{token}', method: 'get', operationId: 'openTokenFormLink', summary: 'Open a token form link',
    scriptPolicy: 'published-form',
    parameters: [pathParameter('token')], responses,
    async handler(event) {
      return render(event, { token: event.params.token })
    },
  }]
}
