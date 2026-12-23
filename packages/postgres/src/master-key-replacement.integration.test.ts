import { randomBytes } from 'node:crypto'
import { emptySchema, installationKeys, loadInstallationKeys, newId, runCoreMigrations, SecretStore, TenantResponseKeyStore, totpSeedAddress } from '@wrongform/kernel'
import type { DatabasePools, InstallationKeys } from '@wrongform/kernel'
import { createSubmissionTrackingToken, replaceMasterKey } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const encoded = (value: Uint8Array) => Buffer.from(value).toString('base64url')

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('replaces the master key across an interruption without losing stored values', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const [first, second, third] = [randomBytes(32), randomBytes(32), randomBytes(32)]
    const { database, tenantId, formId } = await seedRealtimeForm(pool, first)
    const original = installationKeys(first)
    const [user] = await pool.query('SELECT id FROM core.users')
    const userId = String(user?.id)
    const versionId = newId('fv')
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'test')`, [versionId, tenantId, formId, emptySchema('en')])

    const platformSecret = { tenantId: null, owner: 'notify-smtp', name: 'installation-settings' }
    const tenantSecret = { tenantId, owner: 'webhooks', name: 'signing' }
    await new SecretStore(database, original.secrets).put(platformSecret, 'platform value')
    await new SecretStore(database, original.secrets).put(tenantSecret, 'tenant value')
    const dataKey = await database.withTenant(tenantId, tx => new TenantResponseKeyStore(original.responses).current(tx, tenantId))
    const seed = original.secrets.encrypt(totpSeedAddress(userId), 'authenticator seed')
    await pool.query(`INSERT INTO core.auth_identities (id, user_id, provider, subject, data) VALUES ($1,$2,'totp',$2,$3::jsonb)`,
      [newId('aid'), userId, { state: 'active', lastCounter: 7, recovery: [], seed: { ciphertext: encoded(seed.ciphertext), keyVersion: seed.keyVersion } }])
    // More than one batch, with responses that have no protected address between the others.
    const responses = Array.from({ length: 450 }, (_, index) => ({ id: newId('sub'), number: index + 1, sealed: index % 3 !== 0 }))
    for (const { id, number, sealed } of responses) {
      const contact = sealed ? original.secrets.encrypt({ tenantId, owner: 'core-receipt-contact', name: id }, `person-${number}@example.test`) : undefined
      await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta, receipt_recipient, receipt_recipient_key_version)
        VALUES ($1,$2,$3,$4,$5,'{}','{}',$6,$7)`, [id, tenantId, formId, versionId, number, contact?.ciphertext ?? null, contact?.keyVersion ?? null])
    }
    const paymentId = newId('pmt')
    const client = original.secrets.encrypt({ tenantId, owner: 'core-payment-intent', name: paymentId }, 'client value')
    const checkout = original.secrets.encrypt({ tenantId, owner: 'core-payment-checkout-data', name: paymentId }, 'checkout value')
    await pool.query(`INSERT INTO core.payment_intents (id, tenant_id, session_id, form_id, form_version_id, quote_hash, provider,
        provider_binding, amount_minor, currency, mode, provider_intent_id, client_ciphertext, client_key_version, expires_at,
        checkout_data_ciphertext, checkout_data_key_version)
      VALUES ($1,$2,$3,$4,$5,repeat('a',64),'fixture/pay',repeat('b',64),1200,'EUR','capture',$1,$6,$7,now(),$8,$9)`,
    [paymentId, tenantId, newId('rs'), formId, versionId, client.ciphertext, client.keyVersion, checkout.ciphertext, checkout.keyVersion])
    const unrelated = () => pool.query('SELECT id, updated_at, revision, content_revision FROM core.submissions ORDER BY id')
    const responseState = await unrelated()

    async function readEverything(keys: InstallationKeys) {
      const secrets = new SecretStore(database, keys.secrets)
      expect(await secrets.get(platformSecret)).toBe('platform value')
      expect(await secrets.get(tenantSecret)).toBe('tenant value')
      const opened = await database.withTenant(tenantId, tx => new TenantResponseKeyStore(keys.responses).current(tx, tenantId))
      expect(encoded(opened.key)).toBe(encoded(dataKey.key))
      const [factor] = await pool.query(`SELECT data->'seed'->>'ciphertext' AS ciphertext, (data->'seed'->>'keyVersion')::int AS version,
        data->>'state' AS state, data->'lastCounter' AS counter FROM core.auth_identities WHERE user_id = $1`, [userId])
      expect(factor).toMatchObject({ state: 'active', counter: 7 })
      expect(keys.secrets.decrypt(totpSeedAddress(userId), Buffer.from(String(factor?.ciphertext), 'base64url'), Number(factor?.version))).toBe('authenticator seed')
      const contacts = await pool.query(`SELECT id, number::int, receipt_recipient AS ciphertext, receipt_recipient_key_version AS version
        FROM core.submissions WHERE receipt_recipient IS NOT NULL`)
      expect(contacts).toHaveLength(300)
      for (const { id, number, ciphertext, version } of contacts) {
        if (!(ciphertext instanceof Uint8Array)) expect.unreachable('Expected a protected address')
        expect(keys.secrets.decrypt({ tenantId, owner: 'core-receipt-contact', name: String(id) }, ciphertext, Number(version))).toBe(`person-${String(number)}@example.test`)
      }
      const [payment] = await pool.query('SELECT client_ciphertext, client_key_version, checkout_data_ciphertext, checkout_data_key_version FROM core.payment_intents')
      if (!(payment?.client_ciphertext instanceof Uint8Array) || !(payment.checkout_data_ciphertext instanceof Uint8Array)) expect.unreachable('Expected payment envelopes')
      expect(keys.secrets.decrypt({ tenantId, owner: 'core-payment-intent', name: paymentId }, payment.client_ciphertext, Number(payment.client_key_version))).toBe('client value')
      expect(keys.secrets.decrypt({ tenantId, owner: 'core-payment-checkout-data', name: paymentId }, payment.checkout_data_ciphertext,
        Number(payment.checkout_data_key_version))).toBe('checkout value')
    }
    const versions = () => pool.query(`
      SELECT key_version AS version FROM core.secrets UNION SELECT substring(kek_ref FROM 9)::int FROM core.encryption_keys
      UNION SELECT (data->'seed'->>'keyVersion')::int FROM core.auth_identities WHERE provider = 'totp'
      UNION SELECT receipt_recipient_key_version FROM core.submissions WHERE receipt_recipient IS NOT NULL
      UNION SELECT client_key_version FROM core.payment_intents UNION SELECT checkout_data_key_version FROM core.payment_intents ORDER BY version`)

    await expect(replaceMasterKey(database, third, second)).rejects.toMatchObject({ code: 'secret.master_key_mismatch' })
    await expect(replaceMasterKey(database, first, first)).rejects.toMatchObject({ code: 'validation.master_key_reused' })
    expect((await loadInstallationKeys(database, first)).version).toBe(1)
    expect(await pool.query('SELECT 1 FROM core.sessions WHERE revoked_at IS NOT NULL')).toEqual([])

    let transactions = 0
    const interrupted: DatabasePools = { ...database, withPlatform(operation, run) {
      if (++transactions === 6) throw new Error('interrupted')
      return database.withPlatform(operation, run)
    } }
    await expect(replaceMasterKey(interrupted, first, second)).rejects.toThrow('interrupted')
    expect(await versions()).toEqual([{ version: 1 }, { version: 2 }])
    await readEverything(await loadInstallationKeys(database, second))
    await expect(loadInstallationKeys(database, first)).rejects.toMatchObject({ code: 'secret.master_key_mismatch' })
    await expect(replaceMasterKey(database, first, third)).rejects.toMatchObject({ code: 'secret.master_key_mismatch' })

    const resumed = await replaceMasterKey(database, first, second)
    expect(resumed).toMatchObject({ keyVersion: 2, activated: false, complete: true })
    expect(await versions()).toEqual([{ version: 2 }])
    const active = await loadInstallationKeys(database, second)
    await readEverything(active)
    await expect(new SecretStore(database, original.secrets).get(tenantSecret)).rejects.toMatchObject({ code: 'secret.key_unavailable' })
    expect(await pool.query('SELECT 1 FROM core.sessions WHERE revoked_at IS NULL')).toEqual([])
    expect(await pool.query("SELECT data FROM core.audit_log WHERE action = 'installation.master_key_replaced'"))
      .toEqual([{ data: { keyVersion: 2, revokedSessions: 1 } }])

    await pool.query(`UPDATE core.secrets SET ciphertext = decode(repeat('01', 40), 'hex') WHERE owner = 'webhooks'`)
    const damaged = await replaceMasterKey(database, second, third).catch((error: unknown) => error)
    expect(damaged).toMatchObject({ code: 'secret.master_key_mismatch' })
    const { ciphertext, keyVersion } = active.secrets.encrypt(tenantSecret, 'tenant value')
    await pool.query("UPDATE core.secrets SET ciphertext = $1, key_version = $2 WHERE owner = 'webhooks'", [ciphertext, keyVersion])
    expect(await replaceMasterKey(database, second, third)).toMatchObject({ keyVersion: 3, activated: true, complete: true })
    const latest = await loadInstallationKeys(database, third)
    await readEverything(latest)
    expect(await versions()).toEqual([{ version: 3 }])
    const tracking = [tenantId, 'rs_fixture', 'sub_fixture'] as const
    expect(createSubmissionTrackingToken(latest)(...tracking)).toBe(createSubmissionTrackingToken(first)(...tracking))
    expect(await unrelated()).toEqual(responseState)
  })
}, 60_000)
