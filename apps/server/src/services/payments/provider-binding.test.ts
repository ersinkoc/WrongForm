import { RequestContextStore } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { canonicalJsonHash } from '../canonical-json.js'
import { createPaymentIntentStore } from './intent-store.js'
import { paymentProviderBinding } from './provider-account.js'
import { createPaymentWebhookRoute } from './webhook-route.js'

const tenantId = 'tnt_01J00000000000000000000001'
const paymentId = 'pmt_01J00000000000000000000001'
const pluginId = 'payment-stripe'
const providerName = 'payment-stripe/stripe'
const accountBinding = 'acct_test_123'

test('accepts verified webhooks after a compatible core plugin minor/patch upgrade and rejects incompatible versions', async () => {
  const run = async (installedVersion: string, lockedVersion: string, storedVersion: string, allowedUpgrade: boolean) => {
    let savedEvents = 0
    let emitted = 0
    const storedBinding = paymentProviderBinding(tenantId, providerName, storedVersion, accountBinding)
    const provider = {
      pluginId, fullName: providerName,
      configSchema: { parse: (value: unknown) => value },
      handleWebhook: async () => ({
        kind: 'verified', binding: accountBinding, deliveryId: 'evt_1', paymentId,
        providerIntentId: 'pi_1', status: 'captured', amountMinor: 1000, originalAmountMinor: 1000, currency: 'USD',
      }),
    }
    const tx = {
      query: async (sql: string) => {
        if (sql.includes('SELECT id FROM core.tenants')) return [{ id: tenantId }]
        if (sql.includes('core.effective_tenant_plugins')) return [{ id: pluginId, version: installedVersion, candidate: 'c1', dependsOn: [] }]
        if (sql.includes('FROM core.payment_intents')) return [{ submissionId: 'sub_1', lockedVersion, binding: storedBinding }]
        if (sql.includes('INSERT INTO core.payment_provider_events')) { savedEvents += 1; return [{ delivery_id: 'evt_1' }] }
        return []
      },
    }
    const requests = new RequestContextStore()
    const route = createPaymentWebhookRoute({
      database: { withTenant: async (_t: string, fn: (sql: typeof tx) => unknown) => fn(tx) } as never,
      kernel: {
        requests,
        isCurrentPlugin: () => true,
        runsPublishedPlugin: (_id: string, published: string) => allowedUpgrade && published === lockedVersion,
        configurations: { forTenant: async () => ({}) },
        registries: { paymentProviders: { byPlugin: () => [provider], get: () => provider } },
        events: { outbox: { bind: () => ({ emit: async () => { emitted += 1 } }) } },
      } as never,
    })
    await requests.run({
      requestId: 'req_1', now: new Date('2026-03-20T15:00:00.000Z'), tenantId,
      actor: { kind: 'system' }, locale: 'en', permissions: { tenant: new Set(), workspaces: new Map() },
    }, () => route.handler({
      request: new Request(`https://forms.example.test/api/public/v1/payments/${tenantId}/${pluginId}/webhook`, {
        method: 'POST', body: '{}', headers: { 'content-type': 'application/json' },
      }),
      params: { tenantId, provider: pluginId }, requestId: 'req_1', clientIp: '127.0.0.1', consumeRateLimit: async () => {},
    } as never))
    return { savedEvents, emitted }
  }
  expect(await run('1.1.0', '1.0.0', '1.0.0', true)).toEqual({ savedEvents: 1, emitted: 1 })
  expect(await run('1.0.0', '1.0.0', '1.0.0', false)).toEqual({ savedEvents: 1, emitted: 1 })
  expect(await run('2.0.0', '1.0.0', '1.0.0', false)).toEqual({ savedEvents: 0, emitted: 0 })
  expect(await run('1.1.0', '1.0.0', '0.9.0', true)).toEqual({ savedEvents: 0, emitted: 0 })
})

test('returns pending instead of unavailable when a concurrent retry wins expired checkoutData reclaim', async () => {
  const checkoutData = { email: 'a@b.test' }
  const digest = canonicalJsonHash(checkoutData)
  const store = createPaymentIntentStore({
    encrypt: () => ({ ciphertext: Buffer.from(digest), keyVersion: 1 }),
    decrypt: () => digest,
  } as never)
  const scope = { tenantId, sessionId: 'rss_01J00000000000000000000001', formId: 'frm_1', formVersionId: 'fv_1', providerBinding: 'a'.repeat(64), checkoutData }
  const quote = { fieldId: 'nd_pay', fieldPath: ['payment'], provider: providerName, amountMinor: 1000, currency: 'USD', mode: 'capture' as const, description: 'Order' }
  const attempt = async (winner: boolean, pendingAfterRace: boolean) => store.claim({
    query: async (sql: string) => {
      if (sql.includes('INSERT INTO core.payment_intents')) return []
      if (sql.includes('SELECT id, coalesce(claim_until > statement_timestamp()')) {
        return [{ id: paymentId, pending: false, ready: false, retryable: true, expiresAt: null, ciphertext: null, keyVersion: null, checkoutCiphertext: Buffer.from(digest), checkoutKeyVersion: 1 }]
      }
      if (sql.includes('UPDATE core.payment_intents SET claim_token')) return winner ? [{ id: paymentId }] : []
      if (sql.includes('SELECT coalesce(claim_until > statement_timestamp()')) return [{ pending: pendingAfterRace }]
      return []
    },
  }, scope, quote, true)
  expect((await attempt(true, true)).kind).toBe('claimed')
  expect((await attempt(false, true)).kind).toBe('pending')
  expect((await attempt(false, false)).kind).toBe('unavailable')
})
