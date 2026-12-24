import { createHash, randomBytes } from 'node:crypto'
import { beforeAll, describe, expect, test, vi } from 'vitest'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { newId } from '../ids.js'
import { hashPassword, verifyPasswordHash } from './passwords.js'
import { createIdentitySessions } from './sessions.js'

const userId = newId('usr')
const sessionId = newId('ses')
const expiry = new Date('2026-12-01T12:00:00Z')
const row = {
  id: sessionId, user_id: userId, active_tenant_id: null, mfa_verified_at: null, mfa_method: null,
  primary_method: null,
  mfa_required: false, is_platform_admin: false, locale: 'tr', expires_at: expiry,
}

function fixture() {
  const query = vi.fn<SqlExecutor['query']>()
  const tenantQuery = vi.fn<SqlExecutor['query']>()
  const database: Pick<DatabasePools, 'withPlatform' | 'withTenant'> = {
    withPlatform(operation, run) {
      expect(operation).toBe('identity')
      return run({ query })
    },
    withTenant(tenantId, run) {
      expect(tenantId).toMatch(/^tnt_/)
      return run({ query: tenantQuery })
    },
  }
  return { query, tenantQuery, sessions: createIdentitySessions(database, { masterKey: new Uint8Array(32).fill(7) }) }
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

test('rotates the existing session only when the passkey factor has valid session proof', async () => {
  const { sessions, query } = fixture()
  query.mockResolvedValueOnce([{ id: userId }]).mockResolvedValueOnce([row])
  const session = await sessions.issue(userId, { mfaSatisfied: false })
  await expect(sessions.completePasskeyMfa({ query }, { ...session, csrfToken: 'invalid' }, userId, sessionId))
    .rejects.toMatchObject({ code: 'auth.csrf_invalid' })
  query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([])
  await expect(sessions.completePasskeyMfa({ query }, session, userId, sessionId)).rejects.toMatchObject({ code: 'auth.invalid_mfa' })
  const rotated = await sessions.completePasskeyMfa({ query }, session, userId, sessionId)
  expect(rotated.token).not.toBe(session.token)
  expect(rotated.csrfToken).not.toBe(session.csrfToken)
  expect(query.mock.calls[4]?.[1]).toContain('auth.mfa.verified')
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
  query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([]).mockResolvedValueOnce([])
  await expect(sessions.revoke(token)).resolves.toBe(true)
  expect(query.mock.lastCall?.[1]?.slice(1)).toEqual([null, null, null, { type: 'system', id: null }, 'auth.session.revoked', 'session', sessionId, { reason: 'system' }])
  await expect(sessions.revoke(token)).resolves.toBe(false)
})

test('rejects inactive users and malformed database rows with structured errors', async () => {
  const { sessions, query } = fixture()
  query.mockResolvedValueOnce([])
  await expect(sessions.issue(userId, { mfaSatisfied: false })).rejects.toMatchObject({ code: 'auth.unauthenticated' })
  query.mockResolvedValueOnce([{ id: userId }]).mockResolvedValueOnce([{ ...row, expires_at: 'invalid' }])
  await expect(sessions.issue(userId, { mfaSatisfied: false })).rejects.toMatchObject({ code: 'db.invalid_session' })
  const noDatabase = () => { throw new Error('No database expected') }
  expect(() => createIdentitySessions({ withPlatform: noDatabase, withTenant: noDatabase }, {
    masterKey: new Uint8Array(31),
  })).toThrow(expect.objectContaining({ code: 'validation.session_config' }))
})

test('consumes the magic token and issues the management session inside one transaction', async () => {
  const { sessions, query } = fixture()
  expect(await sessions.redeemMagicLink('invalid', {})).toBeNull()
  expect(query).not.toHaveBeenCalled()
  const token = randomBytes(32).toString('base64url')
  query.mockResolvedValueOnce([]).mockResolvedValueOnce([])
  expect(await sessions.redeemMagicLink(token, {})).toBeNull()
  expect(query.mock.lastCall?.[1]?.slice(1)).toEqual([null, null, null, { type: 'system', id: null }, 'auth.login.failed', 'session', null, { method: 'magic-link' }])
  query.mockClear()
  query.mockResolvedValueOnce([{ user_id: userId }]).mockResolvedValueOnce([{ user_id: userId, platform_destination: true }])
    .mockResolvedValueOnce([{ id: userId }]).mockResolvedValueOnce([{ ...row, mfa_required: true }]).mockResolvedValueOnce([])
  const issued = await sessions.redeemMagicLink(token, { ip: '127.0.0.1' })
  expect(issued).toMatchObject({ id: sessionId, mfaPending: true, userId, destination: 'platform' })
  expect(issued?.token).not.toBe(token)
  expect(query.mock.calls[1]?.[0]).toContain('SET consumed_at')
  expect(query.mock.calls[3]?.[0]).toContain('INSERT INTO core.sessions')
  expect(query.mock.lastCall?.[1]?.slice(1)).toEqual([
    null, null, null, { type: 'user', id: userId }, 'auth.login.accepted', 'session', sessionId, { method: 'magic-link', mfaPending: true },
  ])
})

test('validates the account profile returned by the platform connection', async () => {
  const { sessions, query } = fixture()
  const profile = { user: { id: userId, name: 'Example', email: 'example@test.invalid', locale: 'tr', isPlatformAdmin: false }, memberships: [] }
  query.mockResolvedValueOnce([profile]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ ...profile, memberships: 'invalid' }])
  await expect(sessions.profile(userId)).resolves.toEqual(profile)
  expect(query.mock.calls[0]?.[1]).toEqual([userId])
  await expect(sessions.profile(userId)).resolves.toBeNull()
  await expect(sessions.profile(userId)).rejects.toMatchObject({ code: 'db.invalid_profile' })
})

test('reads only the active factor flag for the account bound to a verified session', async () => {
  const { sessions, query } = fixture()
  await expect(sessions.totpEnrolled('invalid')).resolves.toBeNull()
  expect(query).not.toHaveBeenCalled()
  const token = randomBytes(32).toString('base64url')
  query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([{ ...row, mfa_required: true }])
  await expect(sessions.totpEnrolled(token)).resolves.toBeNull()
  expect(query).toHaveBeenCalledTimes(2)
  query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([row]).mockResolvedValueOnce([{ enrolled: false }])
  await expect(sessions.totpEnrolled(token)).resolves.toBe(false)
  expect(query.mock.lastCall?.[1]).toEqual([userId])
  query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([row]).mockResolvedValueOnce([{ enrolled: true }])
  await expect(sessions.totpEnrolled(token)).resolves.toBe(true)
})

test('requires the session proof and locks the target membership before switching only the authenticated session', async () => {
  const { sessions, query, tenantQuery } = fixture()
  query.mockResolvedValueOnce([{ id: userId }]).mockResolvedValueOnce([row])
  const issued = await sessions.issue(userId, { mfaSatisfied: false })
  query.mockClear()
  const tenantId = newId('tnt')
  await expect(sessions.switchTenant({ ...issued, token: '' }, tenantId)).rejects.toMatchObject({ code: 'auth.unauthenticated' })
  await expect(sessions.logout({ ...issued, csrfToken: 'invalid' })).rejects.toMatchObject({ code: 'auth.csrf_invalid' })
  expect(query).not.toHaveBeenCalled()

  query.mockResolvedValueOnce([])
  await expect(sessions.logout(issued)).rejects.toMatchObject({ code: 'auth.unauthenticated' })
  query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([{ ...row, mfa_required: true }])
  await expect(sessions.switchTenant(issued, tenantId)).rejects.toMatchObject({ code: 'auth.unauthenticated' })
  expect(tenantQuery).not.toHaveBeenCalled()
  query.mockClear()

  query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([row])
  tenantQuery.mockResolvedValueOnce([])
  await expect(sessions.switchTenant(issued, tenantId)).rejects.toMatchObject({ code: 'auth.forbidden' })
  expect(tenantQuery.mock.calls[0]?.[1]).toEqual([tenantId, userId])
  expect(query).toHaveBeenCalledTimes(2)
  query.mockClear()

  query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([row]).mockResolvedValueOnce([])
  tenantQuery.mockResolvedValueOnce([{ id: 'membership' }])
  await expect(sessions.switchTenant(issued, tenantId)).rejects.toMatchObject({ code: 'auth.unauthenticated' })
  query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([row]).mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([])
  tenantQuery.mockResolvedValueOnce([{ id: 'membership' }])
  await expect(sessions.switchTenant(issued, tenantId)).resolves.toBeUndefined()
  expect(query.mock.calls.at(-2)?.[1]).toEqual([tenantId, sessionId, userId])
  expect(query.mock.lastCall?.[1]?.slice(1)).toEqual([
    null, null, null, { type: 'user', id: userId }, 'auth.session.tenant_selected', 'session', sessionId, { tenantId },
  ])

  query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([{ ...row, mfa_required: true }])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([])
  await expect(sessions.logout(issued)).resolves.toBeUndefined()
  expect(query.mock.calls.at(-2)?.[0]).toContain('SET revoked_at')
  expect(query.mock.calls.at(-2)?.[1]).toEqual([sessionId])
  expect(query.mock.lastCall?.[1]?.slice(1)).toEqual([
    null, null, null, { type: 'user', id: userId }, 'auth.session.revoked', 'session', sessionId, { reason: 'logout' },
  ])
})

test('lists only eligible active sessions and denies access without verified credentials', async () => {
  const { sessions, query } = fixture()
  await expect(sessions.listOwnSessions('invalid', { limit: 10, after: null })).rejects.toMatchObject({ code: 'auth.unauthenticated' })
  expect(query).not.toHaveBeenCalled()
  const token = randomBytes(32).toString('base64url')
  query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([{ ...row, mfa_required: true }])
  await expect(sessions.listOwnSessions(token, { limit: 10, after: null })).rejects.toMatchObject({ code: 'auth.unauthenticated' })
  const summary = { id: sessionId, method: 'password', ip: null, userAgent: 'Chromium', createdAt: expiry, expiresAt: expiry, current: true }
  query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([row]).mockResolvedValueOnce([summary])
  await expect(sessions.listOwnSessions(token, { limit: 10, after: null })).resolves.toEqual([summary])
  expect(query.mock.lastCall?.[1]).toEqual([userId, sessionId, null, 11])
})

test('locks the account before remotely revoking a session and audits only a state change', async () => {
  const { sessions, query } = fixture()
  query.mockResolvedValueOnce([{ id: userId }]).mockResolvedValueOnce([row])
  const session = await sessions.issue(userId, { mfaSatisfied: false })
  const id = newId('ses')
  await expect(sessions.revokeOwnSession({ ...session, csrfToken: 'invalid' }, id)).rejects.toMatchObject({ code: 'auth.csrf_invalid' })
  query.mockResolvedValueOnce([{ id: userId }]).mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([row])
  await expect(sessions.revokeOwnSession(session, sessionId)).rejects.toMatchObject({ code: 'conflict.current_session' })
  expect(query.mock.calls[2]?.[0]).toContain('FOR UPDATE OF u')
  query.mockResolvedValueOnce([{ id: userId }]).mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([row])
    .mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([{ id }]).mockResolvedValueOnce([])
  await expect(sessions.revokeOwnSession(session, id)).resolves.toBeUndefined()
  expect(query.mock.lastCall?.[1]).toContain('auth.session.revoked')
  query.mockResolvedValueOnce([{ id: userId }]).mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([row])
    .mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([])
  await expect(sessions.revokeOwnSession(session, id)).resolves.toBeUndefined()
  expect(query.mock.lastCall?.[1]).toEqual([userId, sessionId, id])
})

test('requires recent authentication before ending the current account’s active sessions', async () => {
  const { sessions, query } = fixture()
  const token = randomBytes(32).toString('base64url')
  query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([row])
  const verified = await sessions.verify(token)
  const proof = { token, csrfToken: verified?.csrfToken ?? expect.unreachable('Expected a verified session') }
  query.mockResolvedValueOnce([{ id: userId }]).mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([row]).mockResolvedValueOnce([])
  await expect(sessions.revokeOwnSessions(proof)).rejects.toMatchObject({ code: 'auth.session_reauthentication_required' })
  expect(query.mock.lastCall?.[1]).toEqual([sessionId])
  query.mockResolvedValueOnce([{ id: userId }]).mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([row])
    .mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([{ count: 2 }]).mockResolvedValueOnce([])
  await expect(sessions.revokeOwnSessions(proof)).resolves.toBeUndefined()
  expect(query.mock.calls.at(-2)?.[1]).toEqual([userId, sessionId])
  expect(query.mock.lastCall?.[1]?.slice(1)).toEqual([
    null, null, null, { type: 'user', id: userId }, 'auth.sessions.revoked', 'user', userId, { reason: 'account', count: 2 },
  ])
})

test('binds provider reauthentication to the verified session and its provider revision', async () => {
  const { sessions, query } = fixture()
  const token = randomBytes(32).toString('base64url')
  const tenantId = newId('tnt')
  const providerId = newId('oid')
  const providerRow = { ...row, active_tenant_id: tenantId, primary_method: 'oidc' }
  query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([providerRow])
  const verified = await sessions.verify(token)
  const credential = { token, csrfToken: verified?.csrfToken ?? expect.unreachable('Expected the verified session') }
  query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([providerRow])
  await expect(sessions.beginFederatedReauthentication(credential, 'saml')).rejects.toMatchObject({ code: 'auth.forbidden' })
  query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([providerRow])
    .mockResolvedValueOnce([{ providerId, providerRevision: '3' }])
  await expect(sessions.beginFederatedReauthentication(credential, 'oidc')).resolves.toEqual({
    scope: { tenantId, providerId, providerRevision: '3' },
    proof: { sessionId, tokenHash: createHash('sha256').update(token).digest('hex') },
  })
})

test('rotates only the original provider session and audits successful verification', async () => {
  const { sessions, query } = fixture()
  const bound = { sessionId, tokenHash: 'a'.repeat(64) }
  const scope = { tenantId: newId('tnt'), providerId: newId('sam'), providerRevision: '1' }
  const subject = 'b'.repeat(64)
  const enforceNetwork = vi.fn(async () => {})
  const complete = () => sessions.completeFederatedReauthentication('saml', scope, bound, subject, expiry, enforceNetwork)
  query.mockResolvedValueOnce([])
  await expect(complete()).resolves.toBeNull()
  query.mockResolvedValueOnce([{ id: userId }]).mockResolvedValueOnce([])
  await expect(complete()).resolves.toBeNull()

  query.mockResolvedValueOnce([{ id: userId }]).mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([])
  const renewed = await complete() ?? expect.unreachable('Expected changed credentials')
  const rotated = createHash('sha256').update(renewed.token).digest('hex')
  expect(query.mock.calls.at(-2)?.[1]).toEqual([
    sessionId, bound.tokenHash, userId, 'saml', scope.tenantId, scope.providerId, scope.providerRevision, expiry.toISOString(), rotated, subject,
  ])
  expect(query.mock.lastCall?.[1]?.slice(1)).toEqual([
    null, null, null, { type: 'user', id: userId }, 'auth.session.reauthenticated', 'session', sessionId, { method: 'saml' },
  ])
  expect(enforceNetwork).toHaveBeenCalledTimes(3)
})

test('reports password settings only for a verified general session and follows the current account policy', async () => {
  const { sessions, query } = fixture()
  const token = randomBytes(32).toString('base64url')
  await expect(sessions.passwordStatus('invalid')).resolves.toBeNull()
  expect(query).not.toHaveBeenCalled()
  query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([{ ...row, mfa_required: true }])
  await expect(sessions.passwordStatus(token)).resolves.toBeNull()
  query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([row]).mockResolvedValueOnce([])
  await expect(sessions.passwordStatus(token)).resolves.toBeNull()
  query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([row])
    .mockResolvedValueOnce([{ hasPassword: true }]).mockResolvedValueOnce([{ minLength: 12, requiresBreachList: true }])
  await expect(sessions.passwordStatus(token)).resolves.toEqual({ available: false, minLength: 12 })
  expect(query.mock.lastCall?.[1]).toEqual([userId, 8])
  query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([row])
    .mockResolvedValueOnce([{ hasPassword: true }]).mockResolvedValueOnce([{ minLength: 18, requiresBreachList: false }])
  await expect(sessions.passwordStatus(token)).resolves.toEqual({ available: true, minLength: 18 })
})

describe('changing an existing password', () => {
  const currentPassword = 'Fixture current password'
  const newPassword = 'Fixture new password'
  let stored: string

  beforeAll(async () => { stored = await hashPassword(currentPassword) })

  async function signedInFixture() {
    const { sessions, query } = fixture()
    query.mockResolvedValueOnce([{ id: userId }]).mockResolvedValueOnce([row])
    const proof = await sessions.issue(userId, { mfaSatisfied: false })
    query.mockClear()
    return { sessions, query, proof }
  }

  async function passwordFixture() {
    const account = await signedInFixture()
    account.query.mockResolvedValueOnce([{ id: userId }]).mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([row])
      .mockResolvedValueOnce([{ password_hash: stored, email: 'account-fixture@example.test' }])
    return account
  }

  function expectNoPasswordChange(query: ReturnType<typeof fixture>['query']) {
    expect(query.mock.calls.some(([sql]) =>
      sql.includes('SET password_hash') || sql.includes('write_audit_record') || sql.includes('SET revoked_at'),
    )).toBe(false)
  }

  test('rejects invalid CSRF proof before reading the account', async () => {
    const { sessions, query, proof } = await signedInFixture()
    await expect(sessions.changePassword({ ...proof, csrfToken: 'invalid' }, { currentPassword, newPassword }))
      .rejects.toMatchObject({ code: 'auth.csrf_invalid' })
    expect(query).not.toHaveBeenCalled()
  })

  test('rejects a session with pending MFA', async () => {
    const { sessions, query, proof } = await signedInFixture()
    query.mockResolvedValueOnce([{ id: userId }]).mockResolvedValueOnce([{ id: sessionId }])
      .mockResolvedValueOnce([{ ...row, mfa_required: true }])
    await expect(sessions.changePassword(proof, { currentPassword, newPassword }))
      .rejects.toMatchObject({ code: 'auth.unauthenticated' })
    expectNoPasswordChange(query)
  })

  test('rejects an incorrect current password', async () => {
    const { sessions, query, proof } = await passwordFixture()
    await expect(sessions.changePassword(proof, { currentPassword: 'Invalid fixture password', newPassword }))
      .rejects.toMatchObject({ code: 'validation.current_password' })
    expectNoPasswordChange(query)
  })

  test('rejects an account-derived password before writing or revoking', async () => {
    const { sessions, query, proof } = await passwordFixture()
    await expect(sessions.changePassword(proof, { currentPassword, newPassword: ' ACCOUNT-FIXTURE ', revokeOtherSessions: true }))
      .rejects.toMatchObject({ code: 'validation.password_context' })
    expectNoPasswordChange(query)
  })

  test.each([
    { minLength: 12, requiresBreachList: true, code: 'validation.password_policy_unavailable' },
    { minLength: 30, requiresBreachList: false, code: 'validation.password_too_short' },
  ])('does not apply the password change on $code', async ({ minLength, requiresBreachList, code }) => {
    const { sessions, query, proof } = await passwordFixture()
    query.mockResolvedValueOnce([{ minLength, requiresBreachList, changed: false }])
    await expect(sessions.changePassword(proof, { currentPassword, newPassword })).rejects.toMatchObject({ code })
    expect(query.mock.calls.some(([sql]) => sql.includes('write_audit_record') || sql.includes('SET revoked_at'))).toBe(false)
  })

  test('stores a valid new hash and a secret-free audit record', async () => {
    const { sessions, query, proof } = await passwordFixture()
    query.mockResolvedValueOnce([{ minLength: 12, requiresBreachList: false, changed: true }]).mockResolvedValueOnce([])
    await sessions.changePassword(proof, { currentPassword, newPassword })
    const [id, baseLength, encoded, length] = query.mock.calls.at(-2)?.[1] ?? []
    expect(id).toBe(userId)
    expect(baseLength).toBe(8)
    expect(length).toBe(newPassword.length)
    expect(typeof encoded).toBe('string')
    if (typeof encoded !== 'string') throw new Error('Expected a stored password hash')
    await expect(verifyPasswordHash(newPassword, encoded)).resolves.toBe(true)
    expect(query.mock.lastCall?.[1]?.slice(1)).toEqual([
      null, null, null, { type: 'user', id: userId }, 'auth.password.changed', 'user', userId, {},
    ])
  })

  test('revokes other sessions on request while keeping the current session', async () => {
    const { sessions, query, proof } = await passwordFixture()
    query.mockResolvedValueOnce([{ minLength: 12, requiresBreachList: false, changed: true }])
      .mockResolvedValueOnce([]).mockResolvedValueOnce([{ count: 2 }]).mockResolvedValueOnce([])
    await sessions.changePassword(proof, { currentPassword, newPassword, revokeOtherSessions: true })
    expect(query.mock.calls.at(-2)?.[1]).toEqual([userId, sessionId])
    expect(query.mock.lastCall?.[1]?.slice(1)).toEqual([
      null, null, null, { type: 'user', id: userId }, 'auth.sessions.revoked', 'user', userId, { reason: 'password-change', count: 2 },
    ])
  })
})

describe('creating the first password', () => {
  const newPassword = 'Fixture first password'

  async function passwordlessFixture(session = row) {
    const { sessions, query } = fixture()
    query.mockResolvedValueOnce([{ id: userId }]).mockResolvedValueOnce([row])
    const proof = await sessions.issue(userId, { mfaSatisfied: false })
    query.mockClear()
    query.mockResolvedValueOnce([{ id: userId }]).mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([session])
    return { sessions, query, proof }
  }

  test('refuses a session with pending MFA', async () => {
    const { sessions, proof } = await passwordlessFixture({ ...row, mfa_required: true })
    await expect(sessions.createPassword(proof, { newPassword })).rejects.toMatchObject({ code: 'auth.unauthenticated' })
  })

  test('refuses an account that is no longer active', async () => {
    const { sessions, query, proof } = await passwordlessFixture()
    query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([])
    await expect(sessions.createPassword(proof, { newPassword })).rejects.toMatchObject({ code: 'auth.unauthenticated' })
  })

  test('stores the password only while the account has none', async () => {
    const { sessions, query, proof } = await passwordlessFixture()
    query.mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([{ hasPassword: false, email: 'account-fixture@example.test' }])
      .mockResolvedValueOnce([{ minLength: 12, requiresBreachList: false, changed: true }]).mockResolvedValueOnce([])
    await sessions.createPassword(proof, { newPassword })
    expect(query.mock.calls.at(-2)?.[1]?.at(-1)).toBe(false)
    expect(query.mock.lastCall?.[1]?.slice(1)).toEqual([
      null, null, null, { type: 'user', id: userId }, 'auth.password.created', 'user', userId, {},
    ])
  })
})

test('locks installation security before it checks an administrator’s session for account operations', async () => {
  const { sessions, query } = fixture()
  query.mockResolvedValueOnce([{ id: userId }]).mockResolvedValueOnce([row])
  const session = await sessions.issue(userId, { mfaSatisfied: false })
  const operations = [
    () => sessions.revokeInstallationSessions(session, { scope: 'all' }),
    () => sessions.resetAccountFactors(session, { email: 'member@example.test', verification: 'in-person' }, 'fixture'),
  ]
  for (const operation of operations) {
    query.mockClear()
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: userId }]).mockResolvedValueOnce([{ id: sessionId }]).mockResolvedValueOnce([row])
    await expect(operation()).rejects.toMatchObject({ code: 'auth.forbidden' })
    expect(query.mock.calls[0]?.[0]).toContain('pg_advisory_xact_lock')
    expect(query).toHaveBeenCalledTimes(4)
  }
})
