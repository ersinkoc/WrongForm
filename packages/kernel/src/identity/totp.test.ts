import { createHash } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { newId } from '../ids.js'
import { SecretKeyRing } from '../security/secrets.js'
import { createSessionTokens } from './session-tokens.js'
import { totpCode } from './totp-code.js'
import { createIdentityTotp } from './totp.js'

const key = new Uint8Array(32).fill(8)
const ring = new SecretKeyRing(1, [{ version: 1, key }])
const tokens = createSessionTokens(key)
const id = newId('ses')
const userId = newId('usr')
const now = new Date('2026-12-01T12:00:00Z')
const expires = new Date('2026-12-01T12:30:00Z')
const rawSeed = Buffer.from('12345678901234567890')
const cipher = ring.encrypt({ tenantId: null, owner: 'auth-totp', name: `seed:${userId}` }, rawSeed.toString('base64url'))
const seed = { keyVersion: cipher.keyVersion, ciphertext: Buffer.from(cipher.ciphertext).toString('base64url') }
const step = Math.floor(now.getTime() / 30_000)
const code = totpCode(rawSeed, step)
const pending = { state: 'pending', sessionId: id, expiresAt: now.getTime() + 10_000, seed } as const

function fixture(mfaRequiredForPlatformAdmins = true) {
  const query = vi.fn<SqlExecutor['query']>()
  const database: Pick<DatabasePools, 'withPlatform'> = {
    withPlatform(operation, run) {
      expect(operation).toBe('identity')
      return run({ query })
    },
  }
  const token = tokens.create()
  const proof = { token, csrfToken: tokens.csrf(token) }
  const totp = createIdentityTotp(database, { masterKey: key, secretKeys: ring, mfaRequiredForPlatformAdmins })
  function session(factor?: object, expiry = expires, verified = false, platformAdmin = false) {
    query.mockResolvedValueOnce([{ id, user_id: userId }])
      .mockResolvedValueOnce([{ email: 'person@example.test', is_platform_admin: platformAdmin }])
      .mockResolvedValueOnce([{ expires_at: expiry, mfa_verified_at: verified ? now : null }])
      .mockResolvedValueOnce([{ now }])
    if (expiry > now) query.mockResolvedValueOnce(factor ? [{ data: factor }] : [])
  }
  return { query, session, proof, totp }
}

test('checks both session credentials and expiry before reading MFA data', async () => {
  const { query, session, proof, totp } = fixture()
  await expect(totp.setup({ ...proof, token: 'invalid' })).rejects.toMatchObject({ code: 'auth.unauthenticated' })
  await expect(totp.setup({ ...proof, csrfToken: 'invalid' })).rejects.toMatchObject({ code: 'auth.csrf_invalid' })
  expect(query).not.toHaveBeenCalled()
  query.mockResolvedValueOnce([{ id, user_id: userId }])
  await expect(totp.verify(proof, newId('ses'), code)).rejects.toMatchObject({ code: 'auth.unauthenticated' })
  session(undefined, now)
  await expect(totp.setup(proof)).rejects.toMatchObject({ code: 'auth.unauthenticated' })
  expect(query.mock.calls.some(([statement]) => statement.includes('auth_identities'))).toBe(false)
})

test('requires a verified session and preserves the mandatory platform factor', async () => {
  const { query, session, proof, totp } = fixture()
  const remove = totp.remove ?? expect.unreachable('Expected TOTP removal support')
  session()
  await expect(remove(proof, code)).rejects.toMatchObject({ code: 'auth.unauthenticated' })
  query.mockReset()
  session(undefined, expires, true, true)
  await expect(remove(proof, code)).rejects.toMatchObject({ code: 'auth.forbidden' })
  expect(query.mock.calls).toHaveLength(4)
})

test('validates a fresh code and audits complete revocation for an optional platform factor', async () => {
  const { query, session, proof, totp } = fixture(false)
  const remove = totp.remove ?? expect.unreachable('Expected TOTP removal support')
  session({ state: 'active', seed, lastCounter: step, recovery: [] }, expires, true, true)
  query.mockResolvedValueOnce([])
  await expect(remove(proof, code)).rejects.toMatchObject({ code: 'auth.invalid_mfa' })
  expect(query.mock.lastCall?.[1]?.slice(1)).toEqual([
    null, null, null, { type: 'user', id: userId }, 'auth.mfa.failed', 'session', id, { stage: 'removal' },
  ])
  session({ state: 'active', seed, lastCounter: step - 1, recovery: [] }, expires, true, true)
  query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ count: 2 }]).mockResolvedValueOnce([])
  await remove(proof, code)
  expect(query.mock.calls.at(-3)?.[1]).toEqual([userId])
  expect(query.mock.lastCall?.[1]?.slice(1)).toEqual([
    null, null, null, { type: 'user', id: userId }, 'auth.mfa.removed', 'session', id, { method: 'totp', revokedSessions: 2 },
  ])
})

test('returns a session-bound setup seed idempotently and refuses to overwrite an active factor', async () => {
  const { query, session, proof, totp } = fixture()
  session()
  query.mockResolvedValueOnce([{ id: 'factor' }]).mockResolvedValueOnce([])
  const setup = await totp.setup(proof)
  expect(setup).toMatchObject({ secret: expect.stringMatching(/^[A-Z2-7]{32}$/u), expiresAt: '2026-12-01T12:10:00.000Z' })
  expect(query.mock.lastCall?.[1]?.slice(1)).toEqual([
    null, null, null, { type: 'user', id: userId }, 'auth.mfa.enrollment_started', 'session', id, { method: 'totp' },
  ])
  const stored = query.mock.calls.at(-2)?.[1]?.[2]
  expect(stored).toMatchObject({ state: 'pending', sessionId: id, seed: { keyVersion: 1, ciphertext: expect.any(String) } })
  expect(JSON.stringify(stored)).not.toContain(setup.secret)
  if (typeof stored !== 'object' || stored === null) expect.unreachable('Expected a stored factor')
  session(stored)
  await expect(totp.setup(proof)).resolves.toEqual(setup)
  session({ state: 'active', seed, lastCounter: step, recovery: [] })
  await expect(totp.setup(proof)).rejects.toMatchObject({ code: 'conflict.totp_enrolled' })
  expect(query.mock.calls.filter(([statement]) => statement.includes('INSERT INTO core.audit_log'))).toHaveLength(1)
})

test('only confirms the pending factor for its session and rotates the accepted credential', async () => {
  const { query, session, proof, totp } = fixture()
  session({ ...pending, sessionId: newId('ses') })
  await expect(totp.confirm(proof, code)).rejects.toMatchObject({ code: 'auth.invalid_mfa' })
  expect(query.mock.lastCall?.[1]?.slice(1)).toEqual([null, null, null, { type: 'user', id: userId }, 'auth.mfa.failed', 'session', id, { stage: 'enrollment' }])
  session(pending)
  await expect(totp.confirm(proof, 'invalid')).rejects.toMatchObject({ code: 'auth.invalid_mfa' })
  session(pending)
  query.mockResolvedValueOnce([{ id: 'factor' }]).mockResolvedValueOnce([{ count: 0 }]).mockResolvedValueOnce([{ id }]).mockResolvedValueOnce([])
  const confirmed = await totp.confirm(proof, code)
  expect(confirmed.recoveryCodes).toHaveLength(10)
  expect(confirmed.token).not.toBe(proof.token)
  expect(confirmed.csrfToken).toBe(tokens.csrf(confirmed.token))
  expect(query.mock.calls.at(-2)?.[1]).toEqual([id, userId, tokens.digest(confirmed.token), 12, 'totp'])
  expect(query.mock.lastCall?.[1]?.slice(1)).toEqual([null, null, null, { type: 'user', id: userId }, 'auth.mfa.enrolled', 'session', id, { method: 'totp' }])
})

test('advances the factor counter or consumes a recovery code before returning a replacement session', async () => {
  const { query, session, proof, totp } = fixture()
  const recoveryCode = 'an-example-backup-code'
  const hash = createHash('sha256').update(recoveryCode).digest('hex')
  const factor = { state: 'active', seed, lastCounter: step - 1, recovery: [hash] }
  session(factor)
  query.mockResolvedValueOnce([{ id: 'factor' }]).mockResolvedValueOnce([{ id }]).mockResolvedValueOnce([])
  await totp.verify(proof, id, code)
  expect(query.mock.calls.at(-3)?.[1]?.[2]).toMatchObject({ lastCounter: step, recovery: [hash] })
  expect(query.mock.lastCall?.[1]?.slice(1)).toEqual([null, null, null, { type: 'user', id: userId }, 'auth.mfa.verified', 'session', id, { method: 'totp' }])
  session({ ...factor, lastCounter: step })
  await expect(totp.verify(proof, id, code)).rejects.toMatchObject({ code: 'auth.invalid_mfa' })
  session(factor)
  query.mockResolvedValueOnce([{ id: 'factor' }]).mockResolvedValueOnce([{ id }]).mockResolvedValueOnce([])
  await totp.verify(proof, id, recoveryCode)
  expect(query.mock.calls.at(-3)?.[1]?.[2]).toMatchObject({ lastCounter: step - 1, recovery: [] })
  expect(query.mock.lastCall?.[1]?.slice(1)).toEqual([null, null, null, { type: 'user', id: userId }, 'auth.mfa.verified', 'session', id, { method: 'recovery-code' }])
  session({ ...factor, recovery: [] })
  await expect(totp.verify(proof, id, recoveryCode)).rejects.toMatchObject({ code: 'auth.invalid_mfa' })
})
