import { createHash } from 'node:crypto'
import { createIdentitySessions, newId, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePool, DatabasePools } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { withTestDatabase } from './test-database.js'

const databaseTests = process.env.WRONGFORM_DATABASE_TESTS === '1'
const masterKey = new Uint8Array(32).fill(7)

function platform(pool: DatabasePool): Pick<DatabasePools, 'withPlatform'> {
  return {
    withPlatform(operation, run) {
      expect(operation).toBe('identity')
      return pool.transaction(async sql => {
        await sql.query('SET LOCAL ROLE wrongform_platform')
        return run(sql)
      })
    },
  }
}

async function addUser(pool: DatabasePool, platformAdmin = false) {
  const id = newId('usr')
  await pool.query(`INSERT INTO core.users (id, name, email, is_platform_admin, locale) VALUES ($1, $2, $3, $4, 'tr')`,
    [id, 'Identity fixture', `${id.toLowerCase()}@example.test`, platformAdmin])
  return id
}

test.runIf(databaseTests)('persists only the hash and manages sliding expiry, revocation and user status in Postgres', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const userId = await addUser(pool)
    const sessions = createIdentitySessions(platform(pool), { masterKey })
    const issued = await sessions.issue(userId, { mfaSatisfied: false, ip: '127.0.0.1', userAgent: 'Fixture' })
    const digest = createHash('sha256').update(issued.token).digest('hex')
    expect(await pool.query(`SELECT token_hash, user_agent, host(ip) AS ip FROM core.sessions WHERE id = $1`, [issued.id]))
      .toEqual([{ token_hash: digest, user_agent: 'Fixture', ip: '127.0.0.1' }])
    const [before] = await pool.query(`
      UPDATE core.sessions SET expires_at = clock_timestamp() + interval '1 minute' WHERE id = $1 RETURNING expires_at
    `, [issued.id])
    const verified = await sessions.verify(issued.token)
    expect(verified).toMatchObject({ id: issued.id, userId, csrfToken: issued.csrfToken, locale: 'tr', tenantId: null, mfaPending: false })
    if (!(before?.expires_at instanceof Date)) expect.unreachable('Expected the previous expiry')
    expect(verified?.expiresAt.getTime()).toBeGreaterThan(before.expires_at.getTime() + 11 * 60 * 60 * 1_000)
    const another = await sessions.issue(userId, { mfaSatisfied: false })
    expect(another.csrfToken).not.toBe(issued.csrfToken)
    expect(await sessions.revoke(issued.token)).toBe(true)
    expect(await sessions.revoke(issued.token)).toBe(false)
    expect(await sessions.verify(issued.token)).toBeNull()
    await pool.query(`UPDATE core.users SET status = 'disabled' WHERE id = $1`, [userId])
    expect(await sessions.verify(another.token)).toBeNull()
    await expect(sessions.issue(userId, { mfaSatisfied: false })).rejects.toMatchObject({ code: 'auth.unauthenticated' })
  })
}, 20_000)

test.runIf(databaseTests)('withholds MFA access and does not renew the pending lifetime', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const admin = await addUser(pool, true)
    const enrolled = await addUser(pool)
    await pool.query(`INSERT INTO core.auth_identities (id, user_id, provider, subject) VALUES ($1, $2, 'totp', $2)`, [newId('aid'), enrolled])
    const sessions = createIdentitySessions(platform(pool), { masterKey })
    for (const userId of [admin, enrolled]) {
      const pending = await sessions.issue(userId, { mfaSatisfied: false })
      expect(pending.mfaPending).toBe(true)
      expect(await sessions.verify(pending.token)).toMatchObject({ mfaPending: true, mfaVerifiedAt: null, expiresAt: pending.expiresAt })
      const verified = await sessions.issue(userId, { mfaSatisfied: true })
      expect(await sessions.verify(verified.token)).toMatchObject({ mfaPending: false, mfaVerifiedAt: expect.any(Date) })
    }
    const noPlatformRule = createIdentitySessions(platform(pool), { masterKey, mfaRequiredForPlatformAdmins: false })
    expect(await noPlatformRule.issue(admin, { mfaSatisfied: false })).toMatchObject({ mfaPending: false })
    expect(await noPlatformRule.issue(enrolled, { mfaSatisfied: false })).toMatchObject({ mfaPending: true })
  })
}, 20_000)

test.runIf(databaseTests)('rechecks expiry and revocation after waiting for the session row lock', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const userId = await addUser(pool)
    const sessions = createIdentitySessions(platform(pool), { masterKey })
    for (const change of ['expired', 'revoked'] as const) {
      const issued = await sessions.issue(userId, { mfaSatisfied: false })
      const { verification } = await pool.transaction(async sql => {
        await sql.query('SELECT id FROM core.sessions WHERE id = $1 FOR UPDATE', [issued.id])
        const verification = sessions.verify(issued.token)
        await vi.waitFor(async () => {
          const [row] = await pool.query(`
            SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
              AND wait_event_type = 'Lock' AND query LIKE '%token_hash = $1%FOR UPDATE%') AS waiting
          `)
          expect(row?.waiting).toBe(true)
        }, { timeout: 2_000 })
        if (change === 'expired') {
          await sql.query(`UPDATE core.sessions SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1`, [issued.id])
        } else {
          await sql.query(`UPDATE core.sessions SET revoked_at = clock_timestamp() WHERE id = $1`, [issued.id])
        }
        return { verification }
      })
      await expect(verification).resolves.toBeNull()
    }
  })
}, 20_000)

test.runIf(databaseTests)('sees a newly activated factor when session issuance waits for the same account', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const userId = await addUser(pool)
    const sessions = createIdentitySessions(platform(pool), { masterKey })
    const { issuance } = await pool.transaction(async sql => {
      await sql.query('SELECT id FROM core.users WHERE id = $1 FOR UPDATE', [userId])
      const issuance = sessions.issue(userId, { mfaSatisfied: false })
      await vi.waitFor(async () => {
        const [row] = await pool.query(`
          SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
            AND wait_event_type = 'Lock' AND query LIKE '%FROM core.users%FOR KEY SHARE%') AS waiting
        `)
        expect(row?.waiting).toBe(true)
      }, { timeout: 2_000 })
      await sql.query(`INSERT INTO core.auth_identities (id, user_id, provider, subject) VALUES ($1, $2, 'totp', $2)`, [newId('aid'), userId])
      return { issuance }
    })
    expect(await issuance).toMatchObject({ userId, mfaPending: true })
  })
}, 20_000)
