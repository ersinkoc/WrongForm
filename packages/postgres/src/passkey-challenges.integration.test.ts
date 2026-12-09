import { createIdentitySessions, createOpaqueToken, createPasskeyChallenges, digestOpaqueToken, newId, runCoreMigrations } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('binds passkey verification to the flow, origin and active session and consumes a successful challenge once', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const userId = newId('usr')
    const secondUser = newId('usr')
    await pool.query(`INSERT INTO core.users (id, name, email, is_platform_admin) VALUES
      ($1,'Platform','audit-admin@example.test',true), ($2,'Account','audit-member@example.test',false)`, [userId, secondUser])
    const database = identityDatabase(pool)
    const sessions = createIdentitySessions(database, { masterKey: Buffer.alloc(32, 113) })
    const registered = await sessions.issue(userId, { mfaSatisfied: true })
    const pending = await sessions.issue(userId, { mfaSatisfied: false, method: 'password' })
    const other = await sessions.issue(secondUser, { mfaSatisfied: false })
    const challenges = createPasskeyChallenges(database)
    const origin = 'https://forms.example.test'
    const registration = { purpose: 'registration', origin, userId, sessionId: registered.id } as const
    const authentication = { purpose: 'authentication', origin } as const
    const factor = { purpose: 'mfa', origin, userId, sessionId: pending.id } as const
    const denied = { code: 'auth.invalid_passkey_challenge' }
    const verifier = vi.fn(async () => ({ verified: true, value: 'verified' }) as const)
    await expect(challenges.issue({ ...registration, sessionId: pending.id })).rejects.toMatchObject(denied)
    await expect(challenges.issue({ ...factor, sessionId: registered.id })).rejects.toMatchObject(denied)
    const challenge = await challenges.issue(registration)
    const record = () => pool.query('SELECT challenge_hash, consumed_at FROM core.passkey_challenges WHERE challenge_hash = $1', [digestOpaqueToken(challenge)])
    expect(await record()).toEqual([{ challenge_hash: digestOpaqueToken(challenge), consumed_at: null }])
    await expect(challenges.consume({ ...registration, origin: 'https://other.example.test' }, challenge, verifier)).rejects.toMatchObject(denied)
    await expect(challenges.consume({ ...registration, userId: secondUser, sessionId: other.id }, challenge, verifier)).rejects.toMatchObject(denied)
    await expect(challenges.consume(authentication, challenge, verifier)).rejects.toMatchObject(denied)
    await expect(challenges.consume(registration, challenge, async () => ({ verified: false }))).rejects.toMatchObject(denied)
    expect(await record()).toEqual([{ challenge_hash: digestOpaqueToken(challenge), consumed_at: null }])

    const settled = await Promise.allSettled(Array.from({ length: 5 }, () => challenges.consume(registration, challenge, verifier)))
    expect(settled.filter(entry => entry.status === 'fulfilled')).toEqual([{ status: 'fulfilled', value: 'verified' }])
    expect(verifier).toHaveBeenCalledOnce()
    expect(await record()).toEqual([{ challenge_hash: digestOpaqueToken(challenge), consumed_at: expect.any(Date) }])

    const expired = createOpaqueToken()
    await pool.query(`INSERT INTO core.passkey_challenges (challenge_hash, purpose, origin, created_at, expires_at)
      VALUES ($1, 'authentication', $2, statement_timestamp() - INTERVAL '2 minutes', statement_timestamp() - INTERVAL '1 minute')`,
    [digestOpaqueToken(expired), origin])
    await expect(challenges.consume(authentication, expired, verifier)).rejects.toMatchObject(denied)
    const revoked = await challenges.issue(factor)
    await pool.query('UPDATE core.sessions SET revoked_at = statement_timestamp() WHERE id = $1', [pending.id])
    await expect(challenges.consume(factor, revoked, verifier)).rejects.toMatchObject(denied)
    await pool.query(`
      UPDATE core.sessions SET created_at = statement_timestamp() - INTERVAL '15 minutes',
        mfa_verified_at = statement_timestamp() - INTERVAL '15 minutes'
      WHERE id = $1 AND user_id = $2
    `, [registered.id, userId])
    await expect(challenges.issue(registration)).rejects.toMatchObject({ code: 'auth.passkey_reauthentication_required' })

    const primary = await database.withPlatform('identity', tx => sessions.issueAfterPasskey(tx, userId, {}))
    await expect(challenges.issue({ ...factor, sessionId: primary.id })).rejects.toMatchObject(denied)
    const password = await sessions.issue(userId, { mfaSatisfied: false, method: 'password' })
    const secondFactor = { ...factor, sessionId: password.id }
    const proof = await challenges.issue(secondFactor)
    const audit = () => pool.query(`
      SELECT actor, action, subject_id, data FROM core.audit_log
      WHERE tenant_id IS NULL AND subject_id = $1 AND action IN ('auth.mfa.failed','auth.mfa.verified') ORDER BY seq
    `, [password.id])
    const rejected = {
      actor: { type: 'user', id: userId }, action: 'auth.mfa.failed', subject_id: password.id,
      data: { stage: 'verification', method: 'passkey' },
    }
    await expect(challenges.consume(secondFactor, proof, async () => ({ verified: false }))).rejects.toMatchObject(denied)
    await expect(audit()).resolves.toEqual([rejected])
    await expect(pool.query('SELECT consumed_at FROM core.passkey_challenges WHERE challenge_hash = $1', [digestOpaqueToken(proof)]))
      .resolves.toEqual([{ consumed_at: null }])
    await expect(sessions.verify(password.token)).resolves.toMatchObject({ id: password.id, mfaPending: true })
    const completed = await challenges.consume(secondFactor, proof, async tx => ({
      verified: true, value: await sessions.completePasskeyMfa(tx, password, userId, password.id),
    }))
    expect(completed.token).not.toBe(password.token)
    await expect(sessions.verify(password.token)).resolves.toBeNull()
    await expect(sessions.verify(completed.token)).resolves.toMatchObject({ id: password.id, mfaPending: false, primaryMethod: 'password', mfaMethod: 'passkey' })
    await expect(challenges.consume(secondFactor, proof, verifier)).rejects.toMatchObject(denied)
    await expect(audit()).resolves.toEqual([rejected, {
      actor: { type: 'user', id: userId }, action: 'auth.mfa.verified', subject_id: password.id, data: { method: 'passkey' },
    }])
  })
})
