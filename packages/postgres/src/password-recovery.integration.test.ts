import { createFirstPlatformAdmin, createIdentitySessions, createOpaqueToken, createPasswordRecovery, createPasswordVerifier,
  defaultTenantSecurityPolicy, newId, runCoreMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://forms.example.test'
const email = 'password-recovery@example.test'
const password = 'Fixture preceding local password'
const newPassword = 'Fixture replacement local password'

async function withRecovery(run: (fixture: Awaited<ReturnType<typeof recoveryFixture>>) => Promise<void>) {
  await withTestDatabase(async ({ pool }) => run(await recoveryFixture(pool)))
}

async function recoveryFixture(pool: Parameters<typeof runCoreMigrations>[0]) {
  await runCoreMigrations(pool)
  const masterKey = Buffer.alloc(32, 54)
  const { database, tenantId, roleId } = await seedRealtimeForm(pool, masterKey)
  const { id } = await createFirstPlatformAdmin(pool, { email, name: 'Recovery fixture', password })
  const sessions = createIdentitySessions(database, { masterKey })
  const recovery = createPasswordRecovery<string>(database, {
    origin, mfaRequiredForPlatformAdmins: false,
    availableFactors: async (_sql, account) => account.userId === id ? ['totp', 'passkey'] : null,
    verifyFactors: async (_sql, account, factors) => account.userId === id && factors === 'verified fixture' ? ['passkey'] : null,
  })
  const verifier = createPasswordVerifier(database)
  return { id, pool, sessions, recovery, verifier, tenantId, roleId }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('binds recovery to browser, origin and method and atomically closes every old session', { timeout: 25_000 }, async () => {
  await withRecovery(async ({ id, pool, sessions, recovery, verifier }) => {
    const browserToken = createOpaqueToken()
    const session = await sessions.issue(id, { mfaSatisfied: false, method: 'password' })
    const other = await sessions.issue(id, { mfaSatisfied: false, method: 'magic-link' })
    const input = { email, browserToken, origin, method: 'email' } as const
    const unknown = await recovery.begin({ ...input, email: 'unknown@example.test' })
    const { challenge, recipient } = await recovery.begin(input)
    expect(unknown).toEqual({ challenge: expect.stringMatching(/^[\w-]{43}$/u), recipient: null })
    expect(recipient?.email).toBe(email)
    const complete = { browserToken, challenge, origin, method: 'email', newPassword, factors: 'verified fixture' } as const
    for (const invalid of [{ browserToken: createOpaqueToken() }, { origin: 'https://other.example.test' }, { method: 'passkey' as const }, { factors: 'bad' }]) {
      await expect(recovery.complete({ ...complete, ...invalid })).rejects.toMatchObject({ code: 'auth.invalid_credentials' })
    }
    await expect(recovery.complete({ ...complete, newPassword: email.toUpperCase() }))
      .rejects.toMatchObject({ code: 'validation.password_context' })
    expect(await sessions.verify(session.token)).not.toBeNull()
    expect(await verifier.verify({ email, password })).toBe(id)
    await pool.query("ALTER TABLE core.audit_log ADD CONSTRAINT fixture_recovery_rollback CHECK (action <> 'auth.sessions.revoked') NOT VALID")
    await expect(recovery.complete(complete)).rejects.toThrow()
    expect(await verifier.verify({ email, password })).toBe(id)
    expect(await pool.query('SELECT revoked_at FROM core.sessions WHERE user_id = $1', [id]))
      .toEqual([{ revoked_at: null }, { revoked_at: null }])
    await pool.query('ALTER TABLE core.audit_log DROP CONSTRAINT fixture_recovery_rollback')
    const results = await Promise.allSettled([recovery.complete(complete), recovery.complete(complete)])
    expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(await verifier.verify({ email, password })).toBeNull()
    expect(await verifier.verify({ email, password: newPassword })).toBe(id)
    expect(await sessions.verify(session.token)).toBeNull()
    expect(await sessions.verify(other.token)).toBeNull()
    expect(await pool.query("SELECT action, data FROM core.audit_log WHERE subject_id = $1 AND action IN ('auth.password.recovered','auth.sessions.revoked') ORDER BY seq", [id]))
      .toEqual([{ action: 'auth.password.recovered', data: { method: 'email' } }, { action: 'auth.sessions.revoked', data: { reason: 'password-recovery', count: 2 } }])
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('rechecks new organization MFA requirements and excludes the primary passkey from MFA', { timeout: 25_000 }, async () => {
  await withRecovery(async ({ id, pool, recovery, tenantId, roleId, verifier }) => {
    const browserToken = createOpaqueToken()
    const input = { email, browserToken, origin, method: 'passkey' } as const
    const { challenge } = await recovery.begin(input)
    await pool.query(`INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1,$2,$3,$4,'active')`,
      [newId('mem'), tenantId, id, roleId])
    await pool.query('UPDATE core.tenants SET security_policy = $2 WHERE id = $1',
      [tenantId, { ...defaultTenantSecurityPolicy(12), mfa: 'required', allowedMfaMethods: ['passkey'] }])
    const complete = { browserToken, origin, newPassword, factors: 'verified fixture' } as const
    await expect(recovery.complete({ ...complete, method: 'passkey', challenge })).rejects.toMatchObject({ code: 'auth.invalid_credentials' })
    const blocked = await recovery.begin(input)
    await expect(recovery.complete({ ...complete, method: 'passkey', challenge: blocked.challenge }))
      .rejects.toMatchObject({ code: 'auth.invalid_credentials' })
    expect(await verifier.verify({ email, password })).toBe(id)
    const mail = await recovery.begin({ ...input, method: 'email' })
    await recovery.complete({ ...complete, method: 'email', challenge: mail.challenge })
    expect(await verifier.verify({ email, password: newPassword })).toBe(id)
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('refuses expired proof and other outstanding proof after one password replacement', { timeout: 25_000 }, async () => {
  await withRecovery(async ({ id, pool, recovery }) => {
    const browserToken = createOpaqueToken()
    const input = { email, browserToken, origin, method: 'passkey' } as const
    const { challenge: expired } = await recovery.begin(input)
    await pool.query(`UPDATE core.password_recovery_challenges
      SET created_at = statement_timestamp() - interval '6 minutes', expires_at = statement_timestamp() - interval '1 minute' WHERE user_id = $1`, [id])
    const { challenge: outstanding } = await recovery.begin(input)
    const { challenge } = await recovery.begin(input)
    const complete = { browserToken, origin, method: 'passkey', newPassword, factors: 'verified fixture' } as const
    await expect(recovery.complete({ ...complete, challenge: expired })).rejects.toMatchObject({ code: 'auth.invalid_credentials' })
    await recovery.complete({ ...complete, challenge })
    await expect(recovery.complete({ ...complete, challenge: outstanding })).rejects.toMatchObject({ code: 'auth.invalid_credentials' })
  })
})
