import { expect, test } from 'vitest'
import { scimGroups } from './groups.js'
import { scimUrns } from './protocol.js'

const base = 'https://forms.example.test/api/v1/plugins/auth-scim/v2'
const user = 'scu_' + '0'.repeat(26)
const id = 'scg_' + '1'.repeat(26)
const now = new Date('2026-03-10T09:00:00Z')

test('parses group inputs and preserves operation order for member changes', () => {
  expect(scimGroups.readGroup({ schemas: [scimUrns.group], displayName: ' Data operations ', members: [{ value: user }] }))
    .toEqual({ ok: true, value: { displayName: 'Data operations', members: [user] } })
  expect(scimGroups.readList(new URLSearchParams({ filter: 'displayName eq "Data operations"' })))
    .toMatchObject({ ok: true, value: { filter: 'data operations' } })
  expect(scimGroups.readPatch({ schemas: [scimUrns.patch], Operations: [{ op: 'add', path: 'members', value: [{ value: user }] }] }))
    .toEqual({ ok: true, value: [{ field: 'members', operation: 'add', ids: [user] }] })
  expect(scimGroups.readGroup({ schemas: [scimUrns.group], displayName: 'Operations', members: [{ value: 'usr_private' }] }))
    .toMatchObject({ ok: false, type: 'invalidValue' })
})

test('outputs group membership references as canonical SCIM resources', () => {
  const record = { id, displayName: 'Operations', externalId: null, members: [user], createdAt: now, updatedAt: now }
  const resource = {
    schemas: [scimUrns.group], id, displayName: 'Operations', members: [{ value: user, $ref: base + '/Users/' + user }],
    meta: { resourceType: 'Group', created: now.toISOString(), lastModified: now.toISOString(), location: base + '/Groups/' + id },
  }
  expect(scimGroups.writeGroup(record, base)).toEqual(resource)
  expect(scimGroups.writeList({ items: [record], totalResults: 4, startIndex: 2 }, base))
    .toEqual({ schemas: [scimUrns.list], Resources: [resource], itemsPerPage: 1, totalResults: 4, startIndex: 2 })
})
