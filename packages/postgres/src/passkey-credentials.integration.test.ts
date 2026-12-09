import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createIdentitySessions, createOpaqueToken, createRateLimiter, createWrongformKernel, digestOpaqueToken, findPasskeyCredential,
  listPasskeyAuthenticatorIds, listPasskeyCredentials, newId, recordPasskeyUse, registerPasskeyCredential, revokePasskeyCredential, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createPasskeyManagementRoutes, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('isolates authenticators by owner and RP, preserves revocation and advances counters atomically', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const userId = newId('usr')
    const other = newId('usr')
    await pool.query(`INSERT INTO core.users (id, name, email) VALUES
      ($1,'Passkey owner','passkey-owner@example.test'), ($2,'Other account','passkey-other@example.test')`, [userId, other])
    const database = identityDatabase(pool)
    const rpId = 'forms.example.test'
    const address = { rpId, credentialId: 'virtual_credentials_one' }
    const owner = { rpId, userId }
    const publicKey = new Uint8Array([5, 6, 7])
    const registration = { ...owner, ...address, label: 'Laptop', publicKey, counter: 1 }
    const registered = await database.withPlatform('identity', tx => registerPasskeyCredential(tx, registration))
    const phone = await database.withPlatform('identity', tx => registerPasskeyCredential(tx, {
      ...registration, credentialId: 'virtual_credentials_two', label: 'Phone', counter: 0,
    }))
    await expect(database.withPlatform('identity', tx => listPasskeyCredentials(tx, owner)))
      .resolves.toEqual([registered, phone])
    await expect(database.withPlatform('identity', tx => listPasskeyAuthenticatorIds(tx, owner)))
      .resolves.toEqual([address.credentialId, 'virtual_credentials_two'])
    await expect(database.withPlatform('identity', tx => listPasskeyCredentials(tx, { ...owner, userId: other })))
      .resolves.toEqual([])
    await expect(database.withPlatform('identity', tx => registerPasskeyCredential(tx, { ...registration, userId: other })))
      .rejects.toMatchObject({ code: 'conflict.passkey_registered' })
    await expect(database.withPlatform('identity', tx => findPasskeyCredential(tx, { ...address, rpId: 'other.example.test' })))
      .resolves.toBeNull()
    const found = await database.withPlatform('identity', tx => findPasskeyCredential(tx, address))
    expect(found).toMatchObject({ ...owner, credentialId: address.credentialId, counter: 1, publicKey: Buffer.from(publicKey) })
    const credential = found ?? expect.unreachable('Expected the registered passkey')
    const races = await Promise.all([2, 2, 2].map(value => database.withPlatform('identity', tx => recordPasskeyUse(tx, credential, value))))
    expect(races.filter(Boolean)).toHaveLength(1)
    await expect(database.withPlatform('identity', tx => recordPasskeyUse(tx, credential, 1))).resolves.toBe(false)
    await expect(database.withPlatform('identity', tx => listPasskeyCredentials(tx, owner)))
      .resolves.toEqual([{ ...registered, lastUsedAt: expect.any(Date) }, phone])
    const counterless = await database.withPlatform('identity', tx => findPasskeyCredential(tx, { rpId, credentialId: 'virtual_credentials_two' }))
    if (!counterless) expect.unreachable('Expected the second passkey')
    await expect(database.withPlatform('identity', tx => recordPasskeyUse(tx, counterless, 0))).resolves.toBe(true)

    await expect(database.withPlatform('identity', tx => revokePasskeyCredential(tx, { ...owner, userId: other, id: registered.id })))
      .resolves.toBe(false)
    await expect(database.withPlatform('identity', tx => revokePasskeyCredential(tx, { ...owner, id: registered.id }))).resolves.toBe(true)
    await expect(database.withPlatform('identity', tx => revokePasskeyCredential(tx, { ...owner, id: registered.id }))).resolves.toBe(false)
    await expect(database.withPlatform('identity', tx => findPasskeyCredential(tx, address))).resolves.toBeNull()
    await expect(database.withPlatform('identity', tx => registerPasskeyCredential(tx, registration)))
      .rejects.toMatchObject({ code: 'conflict.passkey_registered' })
    await expect(pool.query(`
      SELECT action, subject_id, data FROM core.audit_log WHERE tenant_id IS NULL ORDER BY seq
    `)).resolves.toEqual([
      { action: 'auth.passkey.registered', subject_id: registered.id, data: {} },
      { action: 'auth.passkey.registered', subject_id: phone.id, data: {} },
      { action: 'auth.passkey.revoked', subject_id: registered.id, data: {} },
    ])
    const sessions = createIdentitySessions(database, { masterKey: Buffer.alloc(32, 113) })
    const member = await database.withPlatform('identity', tx => sessions.issueAfterPasskey(tx, userId, {}))
    expect(member).toMatchObject({ userId, mfaPending: false, mfaVerifiedAt: null, tenantId: null })
    await pool.query('UPDATE core.users SET is_platform_admin = true WHERE id = $1', [userId])
    const administrator = await database.withPlatform('identity', tx => sessions.issueAfterPasskey(tx, userId, {}))
    expect(administrator).toMatchObject({ userId, mfaPending: true, mfaVerifiedAt: null, tenantId: null })
    await expect(pool.query(`
      SELECT data FROM core.audit_log WHERE tenant_id IS NULL AND action = 'auth.login.accepted' ORDER BY seq
    `)).resolves.toEqual([
      { data: { method: 'passkey', mfaPending: false } },
      { data: { method: 'passkey', mfaPending: true } },
    ])
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('only allows a recent, unrotated session to revoke its own passkey', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-passkey-revocation-'))
  try {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const userId = newId('usr')
      await pool.query("INSERT INTO core.users (id, name, email, is_platform_admin) VALUES ($1,'Fixture','owner@example.test',true)", [userId])
      const database = identityDatabase(pool)
      const masterKey = Buffer.alloc(32, 113)
      const sessions = createIdentitySessions(database, { masterKey })
      const kernel = await createWrongformKernel({ directory, database, plugins: [], hookLogger: { warn() {}, error() {} } })
      try {
        const origin = 'https://forms.example.test'
        const owner = { userId, rpId: 'forms.example.test' }
        const key = await database.withPlatform('identity', tx => registerPasskeyCredential(tx, {
          ...owner, label: 'Fixture key', credentialId: 'virtual_credentials_one', publicKey: new Uint8Array([5, 6, 7]), counter: 1,
        }))
        const appWith = (verify = sessions.verify) => createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          rateLimiter: createRateLimiter(database, { secret: masterKey }),
          routes: createPasskeyManagementRoutes({ database, kernel, sessions: { verify, profile: sessions.profile },
            publicUrl: origin, mfaRequiredForPlatformAdmins: true }),
        })
        const app = appWith()
        const issue = () => sessions.issue(userId, { mfaSatisfied: true, method: 'password' })
        const request = (session: Awaited<ReturnType<typeof issue>>, method = 'DELETE') => new Request(
          origin + '/api/v1/me/passkeys' + (method === 'DELETE' ? '/' + key.id : ''), {
            method, headers: { origin, cookie: sessionCookies(session).map(value => value.split(';', 1)[0]).join('; '),
              'x-wf-csrf': session.csrfToken },
          })
        const stale = await issue()
        await pool.query(`UPDATE core.sessions SET created_at = statement_timestamp() - INTERVAL '11 minutes',
          mfa_verified_at = statement_timestamp() - INTERVAL '11 minutes' WHERE id = $1`, [stale.id])
        expect((await app.fetch(request(stale, 'GET'))).status).toBe(200)
        const denied = await app.fetch(request(stale))
        expect(denied.status).toBe(403)
        expect(await denied.json()).toMatchObject({ code: 'auth.passkey_reauthentication_required' })

        const rotated = await issue()
        const racingApp = appWith(async token => {
          const verified = await sessions.verify(token)
          await pool.query('UPDATE core.sessions SET token_hash = $2 WHERE id = $1', [rotated.id, digestOpaqueToken(createOpaqueToken())])
          return verified
        })
        expect((await racingApp.fetch(request(rotated))).status).toBe(401)
        expect(await database.withPlatform('identity', tx => listPasskeyCredentials(tx, owner))).toEqual([key])
        expect((await app.fetch(request(await issue()))).status).toBe(204)
        expect(await database.withPlatform('identity', tx => listPasskeyCredentials(tx, owner))).toEqual([])
        expect(await pool.query("SELECT action, subject_id FROM core.audit_log WHERE action = 'auth.passkey.revoked'"))
          .toEqual([{ action: 'auth.passkey.revoked', subject_id: key.id }])
      } finally { await kernel.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 20_000)
