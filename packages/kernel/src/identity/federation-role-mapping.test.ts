import { expect, test } from 'vitest'
import { newId } from '../ids.js'
import { federatedRoleMappingSchema, resolveFederatedRoleMapping } from './federation-role-mapping.js'

const workspaceId = newId('ws')
const grants = [{ workspaceId, permissions: ['submissions:read'] }]
const ruleList = [
  { equals: 'operations', roleKey: 'reviewer', workspaceGrants: grants },
  { equals: 'finance', roleKey: 'editor' },
]

test('maps literal claims and does not apply the default to malformed identity data', () => {
  const mapping = federatedRoleMappingSchema.parse({
    source: 'claim', attribute: 'https://identity.example.test/department', rules: ruleList, defaultRoleKey: 'viewer', syncOnLogin: false,
  })
  expect(resolveFederatedRoleMapping(mapping, { [mapping.attribute]: 'operations' })).toEqual({ roleKey: 'reviewer', workspaceGrants: grants })
  expect(resolveFederatedRoleMapping(mapping, { [mapping.attribute]: 'Operations' })).toEqual({ roleKey: 'viewer', workspaceGrants: [] })
  expect(resolveFederatedRoleMapping(mapping, { [mapping.attribute]: ['operations'] })).toBeNull()
  expect(resolveFederatedRoleMapping(mapping, Object.create({ [mapping.attribute]: 'operations' })))
    .toEqual({ roleKey: 'viewer', workspaceGrants: [] })
})

test('honors administrator-defined priority for overlapping groups and returns a single grant set', () => {
  const mapping = federatedRoleMappingSchema.parse({ source: 'group', attribute: 'groups', rules: ruleList, syncOnLogin: true })
  expect(resolveFederatedRoleMapping(mapping, { groups: ['finance', 'operations', 'other'] }))
    .toEqual({ roleKey: 'reviewer', workspaceGrants: grants })
  expect(resolveFederatedRoleMapping(mapping, { groups: ['finance'] })).toEqual({ roleKey: 'editor', workspaceGrants: [] })
  expect(resolveFederatedRoleMapping(mapping, { groups: ['other'] })).toBeNull()
  expect(resolveFederatedRoleMapping(mapping, { groups: ['operations', 4] })).toBeNull()
  expect(resolveFederatedRoleMapping(mapping, {})).toBeNull()
})

test('rejects invalid roles, workspace permission names and duplicate matching values', () => {
  const base = { source: 'claim', attribute: 'team', syncOnLogin: false }
  expect(federatedRoleMappingSchema.safeParse({ ...base, rules: [ruleList[0], ruleList[0]] }).success).toBe(false)
  expect(federatedRoleMappingSchema.safeParse({ ...base, rules: [{ equals: 'operations', roleKey: 'unknown role' }] }).success).toBe(false)
  expect(federatedRoleMappingSchema.safeParse({ ...base, rules: [{
    equals: 'operations', roleKey: 'reviewer', workspaceGrants: [{ workspaceId, permissions: ['platform:manage'] }],
  }] }).success).toBe(false)
  expect(federatedRoleMappingSchema.safeParse({ ...base, rules: [{
    equals: 'operations', roleKey: 'reviewer', workspaceGrants: [...grants, ...grants],
  }] }).success).toBe(false)
})
