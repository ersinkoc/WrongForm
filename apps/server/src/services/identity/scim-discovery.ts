import { v } from '@oxog/vld'
import { claimScimCredential } from '@wrongform/kernel'
import type { DatabasePools, WrongformKernel } from '@wrongform/kernel'
import type { HttpRoute } from '../../http/route.js'
import { activeScimProvider, scimBasePath, scimCredentialFromRequest, scimJson, scimProblem } from './scim-http.js'

type ScimDiscoveryCollection = 'ServiceProviderConfig' | 'ResourceTypes' | 'Schemas'

export function createScimDiscoveryRoutes({ publicUrl, database, kernel }: {
  readonly publicUrl: string
  readonly database: Pick<DatabasePools, 'withTenant'>
  readonly kernel: Pick<WrongformKernel, 'plugins' | 'registries'>
}): readonly HttpRoute[] {
  const base = new URL(scimBasePath, publicUrl).href
  function route(collection: ScimDiscoveryCollection, single = false): HttpRoute {
    return {
      path: `${scimBasePath}/${collection}${single ? '/{id}' : ''}`, method: 'get',
      operationId: `readScim${collection}${single ? 'Item' : ''}`, summary: `Read SCIM ${collection}`,
      ...(single && { parameters: [{ name: 'id', in: 'path', required: true, schema: v.string().min(1).max(255) }] }),
      responses: { 200: { description: 'SCIM discovery resource' }, 401: { description: 'SCIM token required' } },
      async handler(event) {
        const credentials = await scimCredentialFromRequest(event, 'scim-discovery-ip')
        if (credentials instanceof Response) return credentials
        const credential = await database.withTenant(credentials.tenantId, tx => claimScimCredential(tx, credentials.token))
        if (!credential) return scimProblem(401, 'A valid directory credential is required')
        const provider = activeScimProvider(kernel)
        const id = single ? event.params.id : undefined
        const resources = [...(provider?.users ? ['User'] as const : []), ...(provider?.groups ? ['Group'] as const : [])]
        const resource = provider?.read({ base, collection, resources, ...(id !== undefined && { id }) })
        return resource ? scimJson(resource) : scimProblem(404, 'The discovery resource was not found')
      },
    }
  }
  return [route('ServiceProviderConfig'), route('ResourceTypes'), route('ResourceTypes', true), route('Schemas'), route('Schemas', true)]
}
