import { expect, test } from 'vitest'
import { scimDiscovery } from './discovery.js'
import { scimUrns } from './protocol.js'

const base = 'https://forms.example.test/api/v1/plugins/auth-scim/v2'

test('advertises only the resources provided by the SCIM host', () => {
  expect(scimDiscovery.read({ base, collection: 'ServiceProviderConfig', resources: [] })).toMatchObject({
    patch: { supported: false }, filter: { supported: false }, authenticationSchemes: [{ type: 'oauthbearertoken' }],
    meta: { location: base + '/ServiceProviderConfig' },
  })
  expect(scimDiscovery.read({ base, collection: 'ServiceProviderConfig', resources: ['User'] })).toMatchObject({
    patch: { supported: true }, filter: { supported: true, maxResults: 200 },
  })
  expect(scimDiscovery.read({ base, collection: 'ResourceTypes', resources: ['User'] })).toMatchObject({
    totalResults: 1, Resources: [{ id: 'User', endpoint: '/Users', schema: scimUrns.user }],
  })
  expect(scimDiscovery.read({ base, collection: 'ResourceTypes', resources: ['User'], id: 'Group' })).toBeNull()
  expect(scimDiscovery.read({ base, collection: 'Schemas', resources: ['User', 'Group'], id: scimUrns.group }))
    .toMatchObject({ name: 'Group', attributes: expect.arrayContaining([expect.objectContaining({ name: 'members' })]) })
})
