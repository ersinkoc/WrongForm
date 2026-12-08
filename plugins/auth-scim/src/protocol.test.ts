import { expect, test } from 'vitest'
import { parseScimGroup, parseScimGroupPatch, parseScimList, parseScimUser, parseScimUserPatch, scimList, ScimRequestError, scimUrns } from './protocol.js'

const member = { value: 'scu_00000000000000000000000001' }
const patch = (Operations: readonly unknown[]) => ({ schemas: [scimUrns.patch], Operations })

test('normalizes user names and accepts the bounded group shape', () => {
  expect(parseScimUser({ schemas: [scimUrns.user], userName: ' Editor@Example.test ', id: 'ignored', meta: {} }))
    .toEqual({ schemas: [scimUrns.user], userName: 'editor@example.test', active: true })
  expect(parseScimGroup({ schemas: [scimUrns.group], displayName: ' Operations ', members: [{ ...member, display: 'ignored' }] }))
    .toEqual({ schemas: [scimUrns.group], displayName: 'Operations', members: [member] })
  expect(() => parseScimGroup({ schemas: [scimUrns.group], displayName: 'Operations', members: [member, member] }))
    .toThrow(expect.objectContaining({ scimType: 'invalidValue' }))
  expect(() => parseScimUser({ schemas: [scimUrns.group], userName: 'editor@example.test' })).toThrow(ScimRequestError)
})

test('normalizes SCIM equality and paging with bounded result sizes', () => {
  const parameters = new URLSearchParams({ filter: 'Username Eq "Editor@Example.test"', startIndex: '0', count: '2000' })
  expect(parseScimList(parameters, 'userName')).toEqual({ startIndex: 1, count: 200, filter: 'editor@example.test' })
  expect(parseScimList(new URLSearchParams({ filter: 'displayName eq "Team \\"A\\""', count: '0' }), 'displayName'))
    .toEqual({ startIndex: 1, count: 0, filter: 'team "a"' })
  expect(scimList([], 7, 5)).toEqual({ schemas: [scimUrns.list], totalResults: 7, startIndex: 5, itemsPerPage: 0, Resources: [] })
  expect(() => parseScimList(new URLSearchParams('count=2&count=4'), 'userName')).toThrow(ScimRequestError)
  for (const filter of ['displayName eq "A"', 'userName pr', 'userName eq "a" or active eq true', 'userName eq "broken\\q"']) {
    expect(() => parseScimList(new URLSearchParams({ filter }), 'userName'))
      .toThrow(expect.objectContaining({ scimType: 'invalidFilter' }))
  }
})

test('maps single-field and path-free user PATCH operations in request order', () => {
  expect(parseScimUserPatch(patch([
    { op: 'Replace', path: 'ACTIVE', value: false },
    { op: 'add', value: { displayName: 'Editor', externalId: 'external-1' } },
    { op: 'remove', path: 'externalId' },
  ]))).toEqual([
    { field: 'active', value: false }, { field: 'displayName', value: 'Editor' },
    { field: 'externalId', value: 'external-1' }, { field: 'externalId', value: null },
  ])
  expect(() => parseScimUserPatch(patch([{ op: 'replace', path: 'userName', value: 'other@example.test' }])))
    .toThrow(expect.objectContaining({ scimType: 'invalidPath' }))
  expect(() => parseScimUserPatch(patch([{ op: 'remove', path: 'active' }])))
    .toThrow(expect.objectContaining({ scimType: 'mutability' }))
})

test('distinguishes adding, replacing and removing group members', () => {
  expect(parseScimGroupPatch(patch([
    { op: 'replace', value: { displayName: 'Builders', members: [] } },
    { op: 'add', path: 'members', value: [member] },
    { op: 'remove', path: `members[value eq "${member.value}"]` },
    { op: 'remove', path: 'members', value: [member] },
    { op: 'remove', path: 'members' },
  ]))).toEqual([
    { field: 'displayName', value: 'Builders' }, { field: 'members', operation: 'replace', ids: [] },
    { field: 'members', operation: 'add', ids: [member.value] }, { field: 'members', operation: 'remove', ids: [member.value] },
    { field: 'members', operation: 'remove', ids: [member.value] },
    { field: 'members', operation: 'replace', ids: [] },
  ])
  expect(() => parseScimGroupPatch(patch([{ op: 'remove', path: 'members[display eq "Editor"]' }])))
    .toThrow(expect.objectContaining({ scimType: 'invalidPath' }))
  expect(new ScimRequestError('invalidPath', 'Invalid field').toResponseBody()).toEqual({
    schemas: [scimUrns.error], status: '400', scimType: 'invalidPath', detail: 'Invalid field',
  })
})
