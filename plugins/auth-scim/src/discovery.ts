import type { ScimDiscovery, ScimResource } from '@wrongform/plugin-sdk'
import { scimList, scimUrns } from './protocol.js'

const core = 'urn:ietf:params:scim:schemas:core:2.0:'
const definitions = {
  User: {
    uri: scimUrns.user, endpoint: '/Users', description: 'Directory user',
    attributes: [
      { name: 'userName', type: 'string', required: true, uniqueness: 'server' },
      { name: 'displayName', type: 'string', required: false },
      { name: 'active', type: 'boolean', required: false },
    ],
  },
  Group: {
    uri: scimUrns.group, endpoint: '/Groups', description: 'Directory group',
    attributes: [
      { name: 'displayName', type: 'string', required: true },
      { name: 'members', type: 'complex', required: false, multiValued: true,
        subAttributes: [{ name: 'value', type: 'string', required: true, multiValued: false, mutability: 'immutable',
          returned: 'default', caseExact: true, uniqueness: 'none' }] },
    ],
  },
} as const

function resourceType(base: string, name: ScimResource) {
  const definition = definitions[name]
  return {
    schemas: [core + 'ResourceType'], id: name, name, description: definition.description, endpoint: definition.endpoint,
    schema: definition.uri, schemaExtensions: [], meta: { resourceType: 'ResourceType', location: `${base}/ResourceTypes/${name}` },
  }
}

function resourceSchema(base: string, name: ScimResource) {
  const definition = definitions[name]
  return {
    schemas: [core + 'Schema'], id: definition.uri, name, description: definition.description,
    attributes: definition.attributes.map(attribute => ({
      multiValued: false, mutability: 'readWrite', returned: 'default', caseExact: false, uniqueness: 'none', ...attribute,
    })),
    meta: { resourceType: 'Schema', location: `${base}/Schemas/${definition.uri}` },
  }
}

export const scimDiscovery: ScimDiscovery = {
  read({ base, collection, resources, id }) {
    if (collection === 'ServiceProviderConfig') {
      const supported = resources.length > 0
      return {
        schemas: [core + collection], patch: { supported }, filter: { supported, maxResults: 200 },
        bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
        changePassword: { supported: false }, sort: { supported: false }, etag: { supported: false },
        authenticationSchemes: [{
          type: 'oauthbearertoken', name: 'Organization bearer token', description: 'Organization SCIM provisioning credential',
          specUri: 'https://www.rfc-editor.org/rfc/rfc6750', primary: true,
        }],
        meta: { resourceType: collection, location: `${base}/${collection}` },
      }
    }
    const items = resources.map(resource => collection === 'ResourceTypes' ? resourceType(base, resource) : resourceSchema(base, resource))
    return id === undefined ? scimList(items, items.length, 1) : items.find(item => item.id === id) ?? null
  },
}
