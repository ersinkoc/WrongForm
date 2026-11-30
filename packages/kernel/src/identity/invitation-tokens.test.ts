import { expect, test } from 'vitest'
import { createInvitationToken, invitationDigest, readInvitationToken } from './invitation-tokens.js'

test('invitation tokens bind an opaque value to a tenant, membership and normalized account address', () => {
  const tenantId = 'tnt_00000000000000000000000001'
  const memberId = 'mem_00000000000000000000000001'
  const token = createInvitationToken(tenantId, memberId)
  expect(readInvitationToken(token)).toEqual({ tenantId, memberId })
  expect(createInvitationToken(tenantId, memberId)).not.toBe(token)
  expect(readInvitationToken(`${token}.extra`)).toBeNull()
  expect(readInvitationToken(token.replace('mem_', 'usr_'))).toBeNull()
  expect(invitationDigest(token, 'Invitee@example.test')).toBe(invitationDigest(token, 'invitee@example.test'))
  expect(invitationDigest(token, 'invitee@example.test')).not.toBe(invitationDigest(token, 'other@example.test'))
})
