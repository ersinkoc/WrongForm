import { newId, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { createPaymentIntentStore } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('reserves, reclaims, encrypts and consumes payment intents under tenant isolation',
  { timeout: 35_000 }, async () => {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const { withTenant } = identityDatabase(pool)
      const scope = { tenantId: newId('tnt'), sessionId: newId('rs'), formId: newId('frm'), formVersionId: newId('fv'),
        providerBinding: '1'.repeat(64) }
      const quote = {
        fieldId: 'nd_01', fieldPath: ['fee'], provider: 'payment-fixture/fixture', mode: 'capture',
        amountMinor: 1250, currency: 'EUR', description: 'Application fee',
      } as const
      const store = createPaymentIntentStore(new SecretKeyRing(1, [{ version: 1, key: new Uint8Array(32).fill(17) }]))
      const checkout = {
        providerIntentId: 'provider-checkout-one',
        client: { kind: 'secret', value: 'sample-checkout-secret' },
        expiresAt: new Date(Date.now() + 60_000),
      } as const
      const claim = () => withTenant(scope.tenantId, tx => store.claim(tx, scope, quote))
      const [first, second] = await Promise.all([claim(), claim()])
      const current = [first, second].find(result => result.kind === 'claimed')
        ?? expect.unreachable('Expected one claim')
      expect([first.kind, second.kind].sort()).toEqual(['claimed', 'pending'])
      expect(await withTenant(scope.tenantId, tx => store.getPayable(tx, scope, quote, current.id))).toBeNull()

      await pool.query("UPDATE core.payment_intents SET claim_until = statement_timestamp() - interval '1 second' WHERE id = $1", [current.id])
      const anotherAccount = { ...scope, providerBinding: '2'.repeat(64) }
      await expect(withTenant(scope.tenantId, tx => store.claim(tx, anotherAccount, quote))).resolves.toEqual({ kind: 'unavailable' })
      await expect(withTenant(scope.tenantId, tx => store.claim(tx, scope, quote, false))).resolves.toEqual({ kind: 'unavailable' })
      const singleAttemptScope = { ...scope, sessionId: newId('rs') }
      const claimOnce = (idempotent: boolean) => withTenant(scope.tenantId, tx => store.claim(tx, singleAttemptScope, quote, idempotent))
      const single = await claimOnce(false)
      if (single.kind !== 'claimed') expect.unreachable('Expected the first single-attempt claim')
      await expect(claimOnce(false)).resolves.toEqual({ kind: 'pending' })
      await pool.query("UPDATE core.payment_intents SET claim_until = statement_timestamp() - interval '1 second' WHERE id = $1", [single.id])
      await expect(claimOnce(false)).resolves.toEqual({ kind: 'unavailable' })
      await expect(claimOnce(true)).resolves.toEqual({ kind: 'unavailable' })
      expect(await pool.query('SELECT claim_token, create_is_idempotent FROM core.payment_intents WHERE id = $1', [single.id]))
        .toEqual([{ claim_token: single.token, create_is_idempotent: false }])
      const mapped = { ...scope, sessionId: newId('rs'), checkoutData: { buyer_name: 'Fixture buyer' } }
      const claimMapped = () => withTenant(scope.tenantId, tx => store.claim(tx, mapped, quote))
      const initialMapped = await claimMapped()
      if (initialMapped.kind !== 'claimed') expect.unreachable('Expected a reservation with mapped data')
      const changedMapping = { ...mapped, checkoutData: { buyer_name: 'Other fixture buyer' } }
      await pool.query("UPDATE core.payment_intents SET claim_until = statement_timestamp() - interval '1 second' WHERE id = $1", [initialMapped.id])
      await expect(withTenant(scope.tenantId, tx => store.claim(tx, changedMapping, quote))).resolves.toEqual({ kind: 'unavailable' })
      const [mappedOne, mappedTwo] = await Promise.all([claimMapped(), claimMapped()])
      expect([mappedOne.kind, mappedTwo.kind].sort()).toEqual(['claimed', 'pending'])
      const mappedRetry = [mappedOne, mappedTwo].find(result => result.kind === 'claimed')
        ?? expect.unreachable('Expected the matching data to reclaim the expired reservation')
      expect(mappedRetry.id).toBe(initialMapped.id)
      expect(mappedRetry.token).not.toBe(initialMapped.token)
      await expect(withTenant(scope.tenantId, tx => store.complete(tx, mapped, quote, initialMapped, checkout))).resolves.toBeNull()

      const retry = await claim()
      if (retry.kind !== 'claimed') expect.unreachable('Expected an expired claim to be replaceable')
      expect(retry.id).toBe(current.id)
      expect(retry.token).not.toBe(current.token)
      await expect(withTenant(scope.tenantId, tx => store.complete(tx, scope, quote, current, checkout))).resolves.toBeNull()
      await expect(withTenant(scope.tenantId, tx => store.complete(tx, anotherAccount, quote, retry, checkout))).resolves.toBeNull()
      await expect(withTenant(scope.tenantId, tx => store.complete(tx, scope, quote, retry,
        { ...checkout, expiresAt: new Date(0) }))).resolves.toBeNull()
      const ready = { kind: 'ready', id: retry.id, client: checkout.client, expiresAt: checkout.expiresAt }
      await expect(withTenant(scope.tenantId, tx => store.complete(tx, scope, quote, retry, checkout))).resolves.toEqual(ready)
      await expect(claim()).resolves.toEqual(ready)
      await expect(withTenant(scope.tenantId, tx => store.getPayable(tx, anotherAccount, quote, retry.id))).resolves.toBeNull()
      const [stored] = await pool.query("SELECT encode(client_ciphertext, 'hex') AS ciphertext FROM core.payment_intents WHERE id = $1", [retry.id])
      expect(stored?.ciphertext).toEqual(expect.stringMatching(/^[a-f0-9]+$/u))
      expect(stored?.ciphertext).not.toContain(Buffer.from(checkout.client.value).toString('hex'))

      const otherTenant = newId('tnt')
      await expect(withTenant(otherTenant, tx => tx.query('SELECT id FROM core.payment_intents WHERE id = $1', [retry.id]))).resolves.toEqual([])
      await expect(withTenant(otherTenant, tx => store.claim(tx, scope, quote))).rejects.toMatchObject({ code: '42501' })
      await expect(withTenant(scope.tenantId, tx => store.getPayable(tx,
        { ...scope, sessionId: newId('rs') }, quote, retry.id))).resolves.toBeNull()
      const changedQuote = { ...quote, amountMinor: 2000 }
      await expect(withTenant(scope.tenantId, tx => store.getPayable(tx, scope, changedQuote, retry.id))).resolves.toBeNull()
      const changed = await withTenant(scope.tenantId, tx => store.claim(tx, scope, changedQuote))
      if (changed.kind !== 'claimed') expect.unreachable('Expected a separate reservation for the changed quote')
      expect(changed.id).not.toBe(retry.id)
      await pool.query("UPDATE core.payment_intents SET created_at = statement_timestamp() - interval '16 minutes', claim_until = statement_timestamp() - interval '1 second' WHERE id = $1",
        [changed.id])
      await expect(withTenant(scope.tenantId, tx => store.claim(tx, scope, changedQuote))).resolves.toEqual({ kind: 'unavailable' })

      const proof = await withTenant(scope.tenantId, tx => store.getPayable(tx, scope, quote, retry.id))
        ?? expect.unreachable('Expected ready intent')
      expect(proof).toEqual({ id: retry.id, providerIntentId: checkout.providerIntentId })
      const responseId = newId('sub')
      await expect(withTenant(scope.tenantId, async tx => {
        expect(await store.consume(tx, scope, quote, proof, responseId)).toBe(true)
        throw new Error('transaction rolled back')
      })).rejects.toThrow('transaction rolled back')
      const results = await Promise.all([responseId, newId('sub')].map(id =>
        withTenant(scope.tenantId, tx => store.consume(tx, scope, quote, proof, id))))
      expect(results.filter(Boolean)).toHaveLength(1)
      expect(await withTenant(scope.tenantId, tx => store.getPayable(tx, scope, quote, retry.id))).toBeNull()
      await expect(claim()).resolves.toEqual({ kind: 'unavailable' })
      expect(await pool.query('SELECT consumed_by FROM core.payment_intents WHERE id = $1', [retry.id]))
        .toEqual([{ consumed_by: expect.stringMatching(/^sub_/u) }])
    })
  })
