import { expect, test } from 'vitest'
import { parseOidcIdentity } from './protocol.js'

const clientId = 'wrongform-client'
const identity = { iss: 'https://directory.example.test', sub: 'member' }

test.each([
  { aud: clientId },
  { aud: [clientId], azp: clientId },
])('accepts the configured single audience', claims => {
  expect(parseOidcIdentity({ ...identity, ...claims }, clientId)).toEqual({ issuer: identity.iss, subject: identity.sub })
})

test.each([
  {},
  { aud: [] },
  { aud: 'other-client' },
  { aud: [clientId, 'other-client'] },
  { aud: [clientId, clientId] },
  { aud: clientId, azp: 'other-client' },
  { aud: clientId, azp: null },
])('rejects identity claims outside the configured audience policy', claims => {
  expect(parseOidcIdentity({ ...identity, ...claims }, clientId)).toBeUndefined()
})
