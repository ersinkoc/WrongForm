import { createIdentitySessions, findPasskeyCredential, listPasskeyAuthenticatorIds, listPasskeyCredentials, newId, recordPasskeyUse,
  registerPasskeyCredential, revokePasskeyCredential, runCoreMigrations } from '@wrongform/kernel'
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
