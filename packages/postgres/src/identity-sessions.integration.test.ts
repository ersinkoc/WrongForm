import { createHash } from 'node:crypto'
import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createIdentitySessions, createIdentityTotp, createPasskeyChallenges, newId, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import type { DatabasePool, PermissionSet } from '@wrongform/kernel'
import { createHttpApp, createSessionManagementRoutes, sessionCookies } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { authenticatorCode, freshAuthenticatorCounter, identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const databaseTests = process.env.WRONGFORM_DATABASE_TESTS === '1'
const masterKey = new Uint8Array(32).fill(7)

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
    const sessions = createIdentitySessions(identityDatabase(pool), { masterKey })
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
    const parallel = await sessions.issue(userId, { mfaSatisfied: false })
    expect(another.csrfToken).not.toBe(issued.csrfToken)
    expect(await sessions.verify(another.token)).toMatchObject({ id: another.id })
    expect(await sessions.revoke(issued.token)).toBe(true)
    expect(await sessions.revoke(issued.token)).toBe(false)
    expect(await sessions.verify(issued.token)).toBeNull()
    await pool.query(`UPDATE core.users SET status = 'disabled' WHERE id = $1`, [userId])
    expect(await sessions.verify(another.token)).toBeNull()
    await expect(sessions.issue(userId, { mfaSatisfied: false })).rejects.toMatchObject({ code: 'auth.unauthenticated' })
    expect(await pool.query('SELECT revoked_at FROM core.sessions WHERE user_id = $1 AND id IN ($2, $3)', [userId, another.id, parallel.id]))
      .toEqual([{ revoked_at: expect.any(Date) }, { revoked_at: expect.any(Date) }])
    await pool.query(`UPDATE core.users SET status = 'active' WHERE id = $1`, [userId])
    expect(await sessions.verify(another.token)).toBeNull()
    expect(await sessions.verify(parallel.token)).toBeNull()
    const fresh = await sessions.issue(userId, { mfaSatisfied: false })
    expect(await sessions.verify(fresh.token)).toMatchObject({ id: fresh.id })
  })
}, 20_000)

test.runIf(databaseTests)('revokes disabled-account sessions at upgrade without disturbing active accounts', async () => {
  await withTestDatabase(async ({ pool }) => {
    const migration = '0190_revoke_disabled_account_sessions.sql'
    const migrations = fileURLToPath(new URL('../../kernel/migrations/', import.meta.url))
    const fixtureMigrations = await mkdtemp(join(tmpdir(), 'wrongform-account-disable-revocation-'))
    try {
      const files = (await readdir(migrations)).filter(file => /^\d{4}_.+\.sql$/u.test(file) && file < migration)
      await Promise.all(files.map(file => copyFile(join(migrations, file), join(fixtureMigrations, file))))
      await runCoreMigrations(pool, fixtureMigrations)
      const disabled = await addUser(pool)
      const active = await addUser(pool)
      const sessions = createIdentitySessions(identityDatabase(pool), { masterKey })
      const retired = await sessions.issue(disabled, { mfaSatisfied: false })
      const alreadyRevoked = await sessions.issue(disabled, { mfaSatisfied: false })
      await sessions.revoke(alreadyRevoked.token)
      const before = await pool.query('SELECT revoked_at FROM core.sessions WHERE id = $1', [alreadyRevoked.id])
      const current = await sessions.issue(active, { mfaSatisfied: false })
      await pool.query("UPDATE core.users SET status = 'disabled' WHERE id = $1", [disabled])
      expect(await pool.query('SELECT revoked_at FROM core.sessions WHERE id = $1', [retired.id])).toEqual([{ revoked_at: null }])
      await copyFile(join(migrations, migration), join(fixtureMigrations, migration))
      expect((await runCoreMigrations(pool, fixtureMigrations)).applied).toEqual([migration])
      expect(await pool.query('SELECT revoked_at FROM core.sessions WHERE id = $1', [retired.id])).toEqual([{ revoked_at: expect.any(Date) }])
      expect(await pool.query('SELECT revoked_at FROM core.sessions WHERE id = $1', [alreadyRevoked.id])).toEqual(before)
      expect(await sessions.verify(current.token)).toMatchObject({ id: current.id })
    } finally { await rm(fixtureMigrations, { recursive: true, force: true }) }
  })
}, 20_000)

test.runIf(databaseTests)('serializes session issuance with disabling the account', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const userId = await addUser(pool)
    const sessions = createIdentitySessions(identityDatabase(pool), { masterKey })
    const existing = await sessions.issue(userId, { mfaSatisfied: false })
    const { issuance } = await pool.transaction(async sql => {
      await sql.query("UPDATE core.users SET status = 'disabled' WHERE id = $1", [userId])
      const issuance = sessions.issue(userId, { mfaSatisfied: false }).catch((error: unknown) => error)
      await vi.waitFor(async () => {
        const [row] = await pool.query(`
          SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
            AND wait_event_type = 'Lock' AND query LIKE '%FROM core.users%FOR KEY SHARE%') AS waiting
        `)
        expect(row?.waiting).toBe(true)
      }, { timeout: 2_000 })
      return { issuance }
    })
    expect(await issuance).toMatchObject({ code: 'auth.unauthenticated' })
    expect(await sessions.verify(existing.token)).toBeNull()
    expect(await pool.query('SELECT id FROM core.sessions WHERE user_id = $1 AND revoked_at IS NULL', [userId])).toEqual([])
  })
}, 20_000)

test.runIf(databaseTests)('withholds MFA access and does not renew the pending lifetime', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const admin = await addUser(pool, true)
    const enrolled = await addUser(pool)
    await pool.query(`INSERT INTO core.auth_identities (id, user_id, provider, subject) VALUES ($1, $2, 'totp', $2)`, [newId('aid'), enrolled])
    const sessions = createIdentitySessions(identityDatabase(pool), { masterKey })
    for (const userId of [admin, enrolled]) {
      const pending = await sessions.issue(userId, { mfaSatisfied: false })
      expect(pending.mfaPending).toBe(true)
      expect(await sessions.verify(pending.token)).toMatchObject({ mfaPending: true, mfaVerifiedAt: null, expiresAt: pending.expiresAt })
      const verified = await sessions.issue(userId, { mfaSatisfied: true })
      expect(await sessions.verify(verified.token)).toMatchObject({ mfaPending: false, mfaVerifiedAt: expect.any(Date) })
    }
    const noPlatformRule = createIdentitySessions(identityDatabase(pool), { masterKey, mfaRequiredForPlatformAdmins: false })
    expect(await noPlatformRule.issue(admin, { mfaSatisfied: false })).toMatchObject({ mfaPending: false })
    expect(await noPlatformRule.issue(enrolled, { mfaSatisfied: false })).toMatchObject({ mfaPending: true })
  })
}, 20_000)

test.runIf(databaseTests)('caps active sessions and second-factor rotation at seven days from issuance', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const userId = await addUser(pool)
    const adminId = await addUser(pool, true)
    const database = identityDatabase(pool)
    const sessions = createIdentitySessions(database, { masterKey })
    const totp = createIdentityTotp(database, { masterKey, secretKeys: new SecretKeyRing(1, [{ version: 1, key: masterKey }]) })
    const challenges = createPasskeyChallenges(database)
    const active = await sessions.issue(userId, { mfaSatisfied: false })
    const usedForListing = await sessions.issue(userId, { mfaSatisfied: false })
    const pending = await sessions.issue(adminId, { mfaSatisfied: false, method: 'password' })
    const ageSession = async (id: string, hours: number) => {
      const [row] = await pool.query(`
        UPDATE core.sessions
        SET created_at = date_trunc('milliseconds', statement_timestamp()) - $2::int * INTERVAL '1 hour',
          expires_at = statement_timestamp() + INTERVAL '12 hours'
        WHERE id = $1 RETURNING created_at + INTERVAL '168 hours' AS deadline
      `, [id, hours])
      if (!(row?.deadline instanceof Date)) throw new Error('Expected the session deadline')
      return row.deadline
    }

    const activeDeadline = await ageSession(active.id, 167)
    expect(await sessions.verify(active.token)).toMatchObject({ expiresAt: activeDeadline })
    const passkeyDeadline = await ageSession(pending.id, 167)
    const rotated = await database.withPlatform('identity', sql =>
      sessions.completePasskeyMfa(sql, pending, adminId, pending.id))
    expect(await pool.query('SELECT expires_at FROM core.sessions WHERE id = $1', [pending.id]))
      .toEqual([{ expires_at: passkeyDeadline }])
    expect(await sessions.verify(rotated.token)).toMatchObject({ expiresAt: passkeyDeadline, mfaMethod: 'passkey' })

    const totpPending = await sessions.issue(adminId, { mfaSatisfied: false, method: 'password' })
    const totpDeadline = await ageSession(totpPending.id, 167)
    const setup = await totp.setup(totpPending)
    const confirmed = await totp.confirm(totpPending, authenticatorCode(setup.secret, await freshAuthenticatorCounter()))
    expect(await pool.query('SELECT expires_at FROM core.sessions WHERE id = $1', [totpPending.id]))
      .toEqual([{ expires_at: totpDeadline }])
    expect(await sessions.verify(confirmed.token)).toMatchObject({ expiresAt: totpDeadline, mfaMethod: 'totp' })

    await ageSession(active.id, 169)
    expect(await sessions.verify(active.token)).toBeNull()
    expect((await sessions.listOwnSessions(usedForListing.token, { limit: 10, after: null })).map(row => row.id))
      .toEqual([usedForListing.id])
    const expiredPending = await sessions.issue(adminId, { mfaSatisfied: false, method: 'password' })
    await ageSession(expiredPending.id, 169)
    await expect(totp.setup(expiredPending)).rejects.toMatchObject({ code: 'auth.unauthenticated' })
    await expect(challenges.issue({ purpose: 'mfa', userId: adminId, sessionId: expiredPending.id, origin: 'https://forms.example.test' }))
      .rejects.toMatchObject({ code: 'auth.invalid_passkey_challenge' })
    await expect(database.withPlatform('identity', sql => sessions.completePasskeyMfa(sql, expiredPending, adminId, expiredPending.id)))
      .rejects.toMatchObject({ code: 'auth.invalid_mfa' })
    const longIdle = await createIdentitySessions(database, { masterKey, sessionTtlHours: 240 }).issue(adminId, { mfaSatisfied: false })
    expect(await pool.query('SELECT expires_at = created_at + INTERVAL \'168 hours\' AS capped FROM core.sessions WHERE id = $1',
      [longIdle.id])).toEqual([{ capped: true }])
  })
}, 20_000)

test.runIf(databaseTests)('rechecks expiry and revocation after waiting for the session row lock', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const userId = await addUser(pool)
    const sessions = createIdentitySessions(identityDatabase(pool), { masterKey })
    for (const change of ['expired', 'revoked', 'absolute deadline'] as const) {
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
        } else if (change === 'revoked') {
          await sql.query(`UPDATE core.sessions SET revoked_at = clock_timestamp() WHERE id = $1`, [issued.id])
        } else {
          await sql.query(`UPDATE core.sessions SET created_at = clock_timestamp() - INTERVAL '169 hours' WHERE id = $1`, [issued.id])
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
    const sessions = createIdentitySessions(identityDatabase(pool), { masterKey })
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

test.runIf(databaseTests)('manages account visibility, tenant selection and logout through the HTTP application', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const userId = await addUser(pool)
    const otherUser = await addUser(pool)
    const administrator = await addUser(pool, true)
    await pool.query(`INSERT INTO core.plans (id, name, limits) VALUES ('fixture', 'Fixture', '{}')`)
    const first = { id: newId('tnt'), role: newId('rol') }
    const second = { id: newId('tnt'), role: newId('rol') }
    const suspended = { id: newId('tnt'), role: newId('rol') }
    const foreign = { id: newId('tnt'), role: newId('rol') }
    const invited = { id: newId('tnt'), role: newId('rol') }
    for (const [slug, tenant] of Object.entries({ first, second, suspended, foreign, invited })) {
      await pool.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1, $2, $2, $3, 'fixture')`,
        [tenant.id, slug, slug === 'suspended' ? 'suspended' : 'active'])
      await pool.query(`INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1, $2, 'editor', 'Editor', '{}')`,
        [tenant.role, tenant.id])
      await pool.query(`INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, $4, $5)`,
        [newId('mem'), tenant.id, slug === 'foreign' ? otherUser : userId, tenant.role, slug === 'invited' ? 'invited' : 'active'])
    }
    const sessions = createIdentitySessions(identityDatabase(pool), { masterKey })
    const issued = await sessions.issue(userId, { mfaSatisfied: false })
    const another = await sessions.issue(userId, { mfaSatisfied: false })
    const pending = await sessions.issue(administrator, { mfaSatisfied: false })
    const workspaceId = newId('ws')
    const resolvePermissions = vi.fn<(_userId: string, _tenantId: string) => Promise<PermissionSet | null>>(async () => ({
      tenant: new Set(['forms:read', 'forms:edit']), workspaces: new Map([[workspaceId, new Set(['forms:read'])]]),
    }))
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      routes: createSessionManagementRoutes({ sessions, resolvePermissions }),
    })
    function request(path: string, session = issued, { tenantId, csrf = session.csrfToken, legacy = false }:
      { tenantId?: string; csrf?: string; legacy?: boolean } = {}) {
      const cookie = legacy ? `wf_session=${session.token}; wf_csrf=${session.csrfToken}`
        : sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
      const headers = new Headers({ cookie, 'x-wf-csrf': csrf })
      if (tenantId !== undefined) headers.set('Content-Type', 'application/json')
      return app.fetch(new Request(`https://wrongform.test/api/v1/${path}`, {
        method: path === 'me' ? 'GET' : 'POST', headers,
        ...(tenantId !== undefined && { body: JSON.stringify({ tenantId }) }),
      }))
    }

    const before = await request('me')
    expect(before.status).toBe(200)
    expect(before.headers.get('cache-control')).toBe('no-store')
    expect(await before.json()).toEqual({
      user: { id: userId, email: `${userId.toLowerCase()}@example.test`, name: 'Identity fixture', locale: 'tr', isPlatformAdmin: false },
      memberships: [
        { tenantId: first.id, tenantSlug: 'first', tenantName: 'first', roleId: first.role },
        { tenantId: second.id, tenantSlug: 'second', tenantName: 'second', roleId: second.role },
      ],
      activeTenantId: null, permissions: { tenant: [], workspaces: {} },
    })
    expect(resolvePermissions).not.toHaveBeenCalled()
    expect((await request('session/switch-tenant', issued, { tenantId: first.id, csrf: another.csrfToken })).status).toBe(403)
    expect((await request('session/switch-tenant', issued, { tenantId: first.id, csrf: '' })).status).toBe(403)
    expect((await request('session/switch-tenant', issued, { tenantId: 'invalid' })).status).toBe(422)
    expect((await request('me', pending)).status).toBe(401)
    expect((await request('session/switch-tenant', pending, { tenantId: first.id })).status).toBe(401)
    for (const tenantId of [suspended.id, foreign.id, invited.id, newId('tnt')]) {
      const denied = await request('session/switch-tenant', issued, { tenantId })
      expect(denied.status).toBe(403)
      expect(await denied.json()).toMatchObject({ code: 'auth.forbidden' })
    }
    expect((await request('session/switch-tenant', issued, { tenantId: first.id, legacy: true })).status).toBe(204)
    expect(await (await request('me')).json()).toMatchObject({
      activeTenantId: first.id, permissions: { tenant: ['forms:edit', 'forms:read'], workspaces: { [workspaceId]: ['forms:read'] } },
    })
    expect(resolvePermissions).toHaveBeenCalledExactlyOnceWith(userId, first.id)
    expect(await sessions.verify(another.token)).toMatchObject({ tenantId: null })
    resolvePermissions.mockResolvedValueOnce(null)
    expect(await (await request('me')).json()).toMatchObject({ activeTenantId: null, permissions: { tenant: [], workspaces: {} } })

    const { switchAfterRemoval } = await pool.transaction(async sql => {
      await sql.query(`UPDATE core.memberships SET status = 'removed' WHERE tenant_id = $1 AND user_id = $2`, [first.id, userId])
      const switchAfterRemoval = request('session/switch-tenant', another, { tenantId: first.id })
      await vi.waitFor(async () => {
        const [row] = await pool.query(`
          SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
            AND wait_event_type = 'Lock' AND query LIKE '%FOR SHARE OF m, t%') AS waiting
        `)
        expect(row?.waiting).toBe(true)
      }, { timeout: 2_000 })
      return { switchAfterRemoval }
    })
    expect((await switchAfterRemoval).status).toBe(403)
    expect(await sessions.verify(another.token)).toMatchObject({ tenantId: null })
    expect(await (await request('me')).json()).toMatchObject({ activeTenantId: null, permissions: { tenant: [], workspaces: {} } })
    expect(resolvePermissions).toHaveBeenCalledTimes(2)
    expect((await request('session/switch-tenant', issued, { tenantId: second.id })).status).toBe(204)
    expect(await sessions.verify(issued.token)).toMatchObject({ tenantId: second.id })
    await pool.query(`UPDATE core.tenants SET status = 'suspended' WHERE id = $1`, [second.id])
    expect((await request('auth/logout', issued, { csrf: another.csrfToken })).status).toBe(403)
    expect((await request('auth/logout', pending)).status).toBe(204)
    expect(await sessions.verify(pending.token)).toBeNull()
    const clearedCookies = [
      '__Host-wf_session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
      '__Host-wf_csrf=; Path=/; Secure; SameSite=Lax; Max-Age=0',
      'wf_session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0', 'wf_csrf=; Path=/; Secure; SameSite=Lax; Max-Age=0',
    ]
    for (const logout of await Promise.all([request('auth/logout'), request('auth/logout')])) {
      expect(logout.status).toBe(204)
      expect(logout.headers.getSetCookie()).toEqual(clearedCookies)
      expect(logout.headers.get('Cache-Control')).toBe('no-store')
    }
    const repeated = await request('auth/logout', issued, { legacy: true })
    expect(repeated.status).toBe(204)
    expect(repeated.headers.getSetCookie()).toEqual(clearedCookies)
    const missing = await app.fetch(new Request('https://wrongform.test/api/v1/auth/logout', { method: 'POST' }))
    expect(missing.status).toBe(401)
    expect(missing.headers.getSetCookie()).toEqual([])
    expect((await request('me')).status).toBe(401)
    expect(await sessions.verify(another.token)).toMatchObject({ tenantId: null })
    expect(await pool.query('SELECT seq::int, tenant_id, action, subject_id, data FROM core.audit_log ORDER BY seq')).toEqual([
      { seq: 1, tenant_id: null, action: 'auth.session.tenant_selected', subject_id: issued.id, data: { tenantId: first.id } },
      { seq: 2, tenant_id: null, action: 'auth.session.tenant_selected', subject_id: issued.id, data: { tenantId: second.id } },
      { seq: 3, tenant_id: null, action: 'auth.session.revoked', subject_id: pending.id, data: { reason: 'logout' } },
      { seq: 4, tenant_id: null, action: 'auth.session.revoked', subject_id: issued.id, data: { reason: 'logout' } },
    ])
    await identityDatabase(pool).withTenant(first.id, async sql => {
      expect(await sql.query('SELECT seq FROM core.audit_log')).toEqual([])
    })
  })
}, 20_000)

test.runIf(databaseTests)('serializes independent identity writes and rolls back a logout when its audit insert fails', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const sessions = createIdentitySessions(identityDatabase(pool), { masterKey })
    const users = await Promise.all(Array.from({ length: 5 }, () => addUser(pool)))
    const active = await Promise.all(users.map(id => sessions.issue(id, { mfaSatisfied: false })))
    const [first, ...others] = active
    if (!first) expect.unreachable('Expected an active session')
    await pool.query(`ALTER TABLE core.audit_log ADD CONSTRAINT audit_fixture_failure CHECK (action <> 'auth.session.revoked')`)
    await expect(sessions.logout(first)).rejects.toBeDefined()
    expect(await sessions.verify(first.token)).toMatchObject({ id: first.id })
    expect(await pool.query("SELECT last_seq FROM core.audit_seq WHERE tenant_key = ''")).toEqual([])
    await pool.query('ALTER TABLE core.audit_log DROP CONSTRAINT audit_fixture_failure')
    await Promise.all([sessions.logout(first), ...others.map(session => sessions.logout(session))])
    const audit = await pool.query('SELECT seq::int, subject_id FROM core.audit_log ORDER BY seq')
    expect(audit.map(record => record.seq)).toEqual([1, 2, 3, 4, 5])
    expect(audit.map(record => record.subject_id).sort()).toEqual(active.map(session => session.id).sort())
    expect(await Promise.all(active.map(session => sessions.verify(session.token)))).toEqual(active.map(() => null))
  })
}, 20_000)

test.runIf(databaseTests).each(['oidc', 'saml'] as const)('limits a %s session to one active tenant and a current provider revision', async method => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const userId = await addUser(pool)
    const providerId = newId(method === 'oidc' ? 'oid' : 'sam')
    const first = newId('tnt')
    const second = newId('tnt')
    await pool.query(`INSERT INTO core.plans (id, name, limits) VALUES ('federated-scope', 'Federated Scope', '{}')`)
    for (const [slug, tenantId] of Object.entries({ first, second })) {
      const roleId = newId('rol')
      await pool.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1, $2, $2, 'active', 'federated-scope')`, [tenantId, slug])
      await pool.query(`INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1, $2, 'viewer', 'Viewer', '{}')`, [roleId, tenantId])
      await pool.query(`INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, $4, 'active')`,
        [newId('mem'), tenantId, userId, roleId])
    }
    if (method === 'oidc') {
      await pool.query(`INSERT INTO core.oidc_providers (id, tenant_id, name, issuer, client_id, scopes, trusted_origins, claim_mapping, enabled)
        VALUES ($1, $2, 'SSO', 'https://identity.example.test/', 'wrongform', '{}', '{}', '{}', true)`, [providerId, first])
    } else {
      await pool.query(`INSERT INTO core.saml_providers (id, tenant_id, name, idp_entity_id, entry_point, certificates, email_attribute, claim_mapping, enabled)
        VALUES ($1, $2, 'SSO', 'urn:fixture:idp', 'https://fixture.example.test/saml', ARRAY['fixture certificate'], 'mail', '{}', true)`, [providerId, first])
    }
    const database = identityDatabase(pool)
    const sessions = createIdentitySessions(database, { masterKey })
    const issueProvider = method === 'oidc' ? sessions.issueAfterOidc : sessions.issueAfterSaml
    const issue = (tenantId: string, revision = '1') => database.withPlatform('identity', tx => issueProvider(tx, userId, {
      tenantId, providerId, providerRevision: revision,
    }, {}))
    await expect(issue(second)).rejects.toMatchObject({ code: 'auth.unauthenticated' })
    const scoped = await issue(first)
    expect(await sessions.verify(scoped.token)).toMatchObject({ tenantId: first, primaryMethod: method, mfaPending: false })
    await expect(sessions.switchTenant(scoped, second)).rejects.toMatchObject({ code: 'auth.forbidden' })
    await expect(sessions.switchTenant(scoped, first)).resolves.toBeUndefined()
    expect(await sessions.totpStatus(scoped.token)).toBeNull()
    const totp = createIdentityTotp(database, { masterKey, secretKeys: new SecretKeyRing(1, [{ version: 1, key: masterKey }]) })
    await expect(totp.setup(scoped)).rejects.toMatchObject({ code: 'auth.unauthenticated' })
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      routes: createSessionManagementRoutes({ sessions, resolvePermissions: async () => ({ tenant: new Set(), workspaces: new Map() }) }),
    })
    const response = await app.fetch(new Request('https://forms.example.test/api/v1/me', {
      headers: { cookie: sessionCookies(scoped).map(value => value.split(';', 1)[0]).join('; ') },
    }))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ activeTenantId: first, memberships: [{ tenantId: first }] })
    const other = await issue(first)
    const expired = await issue(first)
    expect(await sessions.verify(scoped.token)).toMatchObject({ id: scoped.id })
    expect(await sessions.verify(other.token)).toMatchObject({ id: other.id })
    await pool.query(`UPDATE core.sessions SET created_at = statement_timestamp() - interval '169 hours',
      expires_at = statement_timestamp() + interval '1 hour' WHERE id = $1`, [expired.id])
    expect(await sessions.verify(expired.token)).toBeNull()
    const logout = await app.fetch(new Request('https://forms.example.test/api/v1/auth/logout', {
      method: 'POST', headers: { cookie: sessionCookies(other).map(value => value.split(';', 1)[0]).join('; '),
        'X-WF-CSRF': other.csrfToken },
    }))
    expect(logout.status).toBe(204)
    expect(await sessions.verify(other.token)).toBeNull()
    expect(await sessions.verify(scoped.token)).toMatchObject({ id: scoped.id })
    await pool.query('UPDATE core.memberships SET status = $3 WHERE tenant_id = $1 AND user_id = $2', [first, userId, 'removed'])
    await expect(sessions.verify(scoped.token)).resolves.toBeNull()
    await pool.query('UPDATE core.memberships SET status = $3 WHERE tenant_id = $1 AND user_id = $2', [first, userId, 'active'])
    const table = method === 'oidc' ? 'core.oidc_providers' : 'core.saml_providers'
    await pool.query(`UPDATE ${table} SET revision = 2 WHERE tenant_id = $1 AND id = $2`, [first, providerId])
    await expect(sessions.verify(scoped.token)).resolves.toBeNull()
    await expect(issue(first)).rejects.toMatchObject({ code: 'auth.unauthenticated' })
    const replacement = await issue(first, '2')
    await pool.query("UPDATE core.tenants SET status = 'suspended' WHERE id = $1", [first])
    await expect(sessions.verify(replacement.token)).resolves.toBeNull()
    const local = await sessions.issue(userId, { method: 'password', mfaSatisfied: false })
    await expect(sessions.switchTenant(local, second)).resolves.toBeUndefined()
    await pool.query("UPDATE core.tenants SET status = 'active' WHERE id = $1", [first])
    const setup = await totp.setup(local)
    const enrolled = await totp.confirm(local, authenticatorCode(setup.secret, await freshAuthenticatorCounter()))
    const code = enrolled.recoveryCodes[0] ?? expect.unreachable('Expected a recovery code')
    const pending = await issue(first, '2')
    expect(pending).toMatchObject({ tenantId: first, primaryMethod: method, mfaPending: true })
    const rotated = await totp.verify(pending, pending.id, code)
    await expect(sessions.verify(pending.token)).resolves.toBeNull()
    await expect(sessions.verify(rotated.token)).resolves.toMatchObject({ tenantId: first, primaryMethod: method, mfaPending: false })
    const remove = totp.remove ?? expect.unreachable('Expected TOTP removal support')
    await expect(remove(rotated, '123456')).rejects.toMatchObject({ code: 'auth.unauthenticated' })
  })
}, 20_000)
