import { v } from '@oxog/vld'
import type { DatabasePools, RequestContextStore } from '@wrongform/kernel'
import { renderRuntimeLink } from '../../http/runtime-html.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { resolveAccessLink } from './access-link.js'

const pathParameter = (name: string): HttpParameter => ({ in: 'path', name, required: true, schema: v.string() })
const responses = {
  200: { description: 'Published form' }, 404: { description: 'Unknown form link' }, 410: { description: 'Closed form link' },
}

export function createRuntimeLinkRoutes({ database, requests }: {
  readonly database: DatabasePools
  readonly requests: RequestContextStore
}): readonly HttpRoute[] {
  return [{
    path: '/f/{tenantSlug}/{slug}', method: 'get', operationId: 'openPublicFormLink', summary: 'Open a public form link',
    parameters: [pathParameter('tenantSlug'), pathParameter('slug')], responses,
    async handler(event) {
      const { slug, tenantSlug } = event.params
      return renderRuntimeLink(event, await resolveAccessLink(database, { slug, tenantSlug }, requests.require().now))
    },
  }, {
    path: '/l/{token}', method: 'get', operationId: 'openTokenFormLink', summary: 'Open a token form link',
    parameters: [pathParameter('token')], responses,
    async handler(event) {
      return renderRuntimeLink(event, await resolveAccessLink(database, { token: event.params.token }, requests.require().now))
    },
  }]
}
