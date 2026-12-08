import { v } from '@oxog/vld'
import { claimScimCredential, scimCredentialTenant, WfError } from '@wrongform/kernel'
import type { DatabasePools, WrongformKernel } from '@wrongform/kernel'
import type { HttpRequest, HttpRoute } from '../../http/route.js'

type ScimDiscoveryCollection = 'ServiceProviderConfig' | 'ResourceTypes' | 'Schemas'

const basePath = '/api/v1/plugins/auth-scim/v2'
const headers = { 'Content-Type': 'application/scim+json', 'Cache-Control': 'no-store' }
const errorSchema = 'urn:ietf:params:scim:api:messages:2.0:Error'

function scimError(status: 401 | 404 | 429, detail: string) {
  return Response.json({ schemas: [errorSchema], status: String(status), detail }, {
    status,
    headers: status === 401 ? { ...headers, 'WWW-Authenticate': 'Bearer realm="WrongForm SCIM"' } : headers,
  })
}

export function createScimDiscoveryRoutes({ publicUrl, database, kernel }: {
  readonly publicUrl: string
  readonly database: Pick<DatabasePools, 'withTenant'>
  readonly kernel: Pick<WrongformKernel, 'plugins' | 'registries'>
}): readonly HttpRoute[] {
  const base = new URL(basePath, publicUrl).href
  function route(collection: ScimDiscoveryCollection, single = false): HttpRoute {
    return {
      path: `${basePath}/${collection}${single ? '/{id}' : ''}`, method: 'get',
      operationId: `readScim${collection}${single ? 'Item' : ''}`, summary: `Read SCIM ${collection}`,
      ...(single && { parameters: [{ name: 'id', in: 'path', required: true, schema: v.string().min(1).max(255) }] }),
      responses: { 200: { description: 'SCIM discovery resource' }, 401: { description: 'SCIM token required' } },
      async handler(event: HttpRequest) {
        if (event.customDomain) return scimError(404, 'The discovery resource was not found')
        try {
          await event.consumeRateLimit({ namespace: 'scim-discovery-ip', subject: event.clientIp ?? 'unavailable', limit: 180, windowMs: 60_000 })
        } catch (error) {
          if (error instanceof WfError && error.code === 'rate_limited') return scimError(429, 'The request rate limit has been reached')
          throw error
        }
        const token = /^Bearer ([^\s,]+)$/iu.exec(event.request.headers.get('authorization') ?? '')?.[1]
        const tenantId = token && scimCredentialTenant(token)
        const credential = token && tenantId && await database.withTenant(tenantId, tx => claimScimCredential(tx, token))
        if (!credential) return scimError(401, 'A valid directory credential is required')
        const provider = kernel.registries.authProviders.get('auth-scim/scim')
        const available = provider?.scim && kernel.plugins.status(provider.pluginId)?.state === 'ready'
        const id = single ? event.params.id : undefined
        const resource = available && provider.scim?.read({ base, collection, resources: [], ...(id !== undefined && { id }) })
        return resource ? Response.json(resource, { headers }) : scimError(404, 'The discovery resource was not found')
      },
    }
  }
  return [route('ServiceProviderConfig'), route('ResourceTypes'), route('ResourceTypes', true), route('Schemas'), route('Schemas', true)]
}
