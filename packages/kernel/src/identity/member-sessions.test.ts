import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from '../db/pools.js'
import { newId } from '../ids.js'
import { createMemberSessionAdministration } from './member-sessions.js'

const principal = { tenantId: newId('tnt'), ownerId: newId('usr'), memberId: newId('mem') }
const userId = newId('usr')
const sessionId = newId('ses')

function fixture() {
  const query = vi.fn<SqlExecutor['query']>()
  const sessions = createMemberSessionAdministration({
    withPlatform(operation, run) {
      expect(operation).toBe('identity')
      return run({ query })
    },
  })
  return { query, sessions }
}

test('requires an active owner and an eligible member before listing organization sessions', async () => {
  const { query, sessions } = fixture()
  query.mockResolvedValueOnce([])
  await expect(sessions.list(principal, { limit: 3, after: null })).rejects.toMatchObject({ code: 'auth.forbidden' })
  expect(query).toHaveBeenCalledTimes(1)

  query.mockResolvedValueOnce([{ id: newId('mem') }]).mockResolvedValueOnce([])
  await expect(sessions.list(principal, { limit: 3, after: null })).rejects.toMatchObject({ code: 'member.not_found' })
  expect(query).toHaveBeenCalledTimes(3)

  const session = { id: sessionId, method: 'password', createdAt: new Date(), expiresAt: new Date() }
  query.mockResolvedValueOnce([{ id: newId('mem') }]).mockResolvedValueOnce([{ user_id: userId }]).mockResolvedValueOnce([session])
  await expect(sessions.list(principal, { limit: 3, after: sessionId })).resolves.toEqual([session])
  expect(query.mock.lastCall?.[1]).toEqual([principal.tenantId, userId, sessionId, 4])
})

test('closes only the requested member session and audits it once', async () => {
  const { query, sessions } = fixture()
  const subject = () => query.mockResolvedValueOnce([{ id: newId('mem') }]).mockResolvedValueOnce([{ user_id: userId }])

  subject().mockResolvedValueOnce([])
  await expect(sessions.close(principal, sessionId)).rejects.toMatchObject({ code: 'session.not_found' })
  expect(query.mock.lastCall?.[1]).toEqual([principal.tenantId, userId, sessionId])

  subject().mockResolvedValueOnce([{ revoked_at: null }]).mockResolvedValueOnce([])
  await expect(sessions.close(principal, sessionId)).rejects.toMatchObject({ code: 'session.not_found' })

  subject().mockResolvedValueOnce([{ revoked_at: null }]).mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([])
  await sessions.close(principal, sessionId)
  expect(query.mock.lastCall?.[1]).toContain('auth.session.revoked')

  subject().mockResolvedValueOnce([{ revoked_at: new Date() }])
  await sessions.close(principal, sessionId)
  expect(query.mock.lastCall?.[1]).toEqual([principal.tenantId, userId, sessionId])
})
