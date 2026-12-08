import { expect, test } from 'vitest'
import { scimUrns } from './protocol.js'
import { scimUsers } from './users.js'

const base = 'https://forms.example.test/api/v1/plugins/auth-scim/v2'
const createdAt = new Date('2026-03-10T09:30:00Z')
const updatedAt = new Date('2026-03-11T09:30:00Z')
const user = {
  id: 'scu_' + '0'.repeat(26), userName: 'alex@example.test', active: false, displayName: null, externalId: 'external-alex', createdAt, updatedAt,
}

test('reads typed SCIM inputs without passing raw protocol fields to the host', () => {
  expect(scimUsers.readUser({ schemas: [scimUrns.user], userName: 'Alex@Example.test', id: 'unused' }))
    .toEqual({ ok: true, value: { userName: 'alex@example.test', active: true } })
  expect(scimUsers.readList(new URLSearchParams({ filter: 'Username Eq "Alex@Example.test"', count: '1' })))
    .toEqual({ ok: true, value: { filter: 'alex@example.test', count: 1, startIndex: 1 } })
  expect(scimUsers.readPatch({ schemas: [scimUrns.patch], Operations: [{ op: 'replace', path: 'active', value: false }] }))
    .toEqual({ ok: true, value: [{ field: 'active', value: false }] })
  expect(scimUsers.readUser({ schemas: [scimUrns.user], userName: 'invalid' })).toMatchObject({ ok: false, type: 'invalidValue' })
  expect(scimUsers.readList(new URLSearchParams({ filter: 'active eq true' }))).toMatchObject({ ok: false, type: 'invalidFilter' })
})

test('returns standards-shaped resources and lists with canonical URLs and ISO timestamps', () => {
  const resource = {
    schemas: [scimUrns.user], id: user.id, userName: user.userName, active: false, externalId: user.externalId,
    meta: { resourceType: 'User', created: createdAt.toISOString(), lastModified: updatedAt.toISOString(), location: base + '/Users/' + user.id },
  }
  expect(scimUsers.writeUser(user, base)).toEqual(resource)
  expect(scimUsers.writeList({ items: [user], totalResults: 4, startIndex: 2 }, base))
    .toEqual({ schemas: [scimUrns.list], Resources: [resource], itemsPerPage: 1, totalResults: 4, startIndex: 2 })
})
