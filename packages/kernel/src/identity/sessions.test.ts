import { createHash, randomBytes } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { newId } from '../ids.js'
import { createIdentitySessions } from './sessions.js'

const userId = newId('usr')
const sessionId = newId('ses')
const expiry = new Date('2026-12-01T12:00:00Z')
const row = {
  id: sessionId, user_id: userId, active_tenant_id: null, mfa_verified_at: null,
  mfa_required: false, is_platform_admin: false, locale: 'tr', expires_at: expiry,
}

function fixture() {
  const query = vi.fn<SqlExecutor['query']>()
  const database: Pick<DatabasePools, 'withPlatform'> = {
    withPlatform(operation, run) {
      expect(operation).toBe('identity')
      return run({ query })
    },
  }
  return { query, sessions: createIdentitySessions(database, { masterKey: new Uint8Array(32).fill(7) }) }
}

test('issues a canonical random credential and reproduces its bound CSRF value during verification', async () => {
  const { sessions, query } = fixture()
  query.mockResolvedValueOnce([{ id: userId }]).mockResolvedValueOnce([row])
    .mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([row])
  const issued = await sessions.issue(userId, { mfaSatisfied: false, ip: '127.0.0.1', userAgent: 'Example' })
  expect(Buffer.from(issued.token, 'base64url')).toHaveLength(32)
  const digest = createHash('sha256').update(issued.token).digest('hex')
  expect(query.mock.calls[1]?.[1]).toEqual(expect.arrayContaining([digest, userId, 12, '127.0.0.1', 'Example']))
  expect(query.mock.calls[1]?.[1]?.includes(issued.token)).toBe(false)
  expect(query.mock.calls[1]?.[1]?.includes(issued.csrfToken)).toBe(false)
  expect(issued).toMatchObject({ id: sessionId, userId, tenantId: null, mfaPending: false, expiresAt: expiry })
  expect(await sessions.verify(issued.token)).toMatchObject({ id: sessionId, csrfToken: issued.csrfToken, locale: 'tr' })
  expect(query.mock.calls[2]?.[1]).toEqual([digest])
})

test('rejects malformed tokens without database access and missing or invalid sessions without identity data', async () => {
  const { sessions, query } = fixture()
  for (const token of ['', 'Z'.repeat(43), 'a'.repeat(42) + 'B']) {
    await expect(sessions.verify(token)).resolves.toBeNull()
    await expect(sessions.revoke(token)).resolves.toBe(false)
  }
  expect(query).not.toHaveBeenCalled()
  const token = randomBytes(32).toString('base64url')
  query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([])
  await expect(sessions.verify(token)).resolves.toBeNull()
  await expect(sessions.verify(token)).resolves.toBeNull()
  query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([])
  await expect(sessions.revoke(token)).resolves.toBe(true)
  await expect(sessions.revoke(token)).resolves.toBe(false)
})

test('rejects inactive users and malformed database rows with structured errors', async () => {
  const { sessions, query } = fixture()
  query.mockResolvedValueOnce([])
  await expect(sessions.issue(userId, { mfaSatisfied: false })).rejects.toMatchObject({ code: 'auth.unauthenticated' })
  query.mockResolvedValueOnce([{ id: userId }]).mockResolvedValueOnce([{ ...row, expires_at: 'invalid' }])
  await expect(sessions.issue(userId, { mfaSatisfied: false })).rejects.toMatchObject({ code: 'db.invalid_session' })
  expect(() => createIdentitySessions({ withPlatform() { throw new Error('No database expected') } }, {
    masterKey: new Uint8Array(31),
  })).toThrow(expect.objectContaining({ code: 'validation.session_config' }))
})
