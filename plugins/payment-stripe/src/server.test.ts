import type { PaymentIntentInput, PluginNetContext } from '@wrongform/plugin-sdk'
import { expect, test, vi } from 'vitest'
import manifest from '../wrongform.plugin.js'
import { paymentField } from './field.js'
import { createStripeProvider } from './server.js'

const signal = new AbortController().signal
const id = 'cs_test_fixtureOne'
const webhookSecret = 'whsec_fixtureSigning'
const reference = 'pmt_' + '1'.repeat(26)
const stripeApi = 'https://api.stripe.com/v1/checkout/sessions'
const url = `https://checkout.stripe.com/c/pay/${id}#checkout-proof`
const checkout = { id, object: 'checkout.session', mode: 'payment', livemode: false, status: 'open', currency: 'eur', amount_total: 2500,
  url, expires_at: 1_800_000_000, client_reference_id: reference }
const charge = { object: 'charge', currency: 'eur', livemode: false, paid: true, captured: true, amount_captured: 2500, amount_refunded: 0, disputed: false }
const payment = { id: 'pi_fixtureOne', object: 'payment_intent', status: 'succeeded', livemode: false,
  currency: 'eur', amount_received: 2500, amount_capturable: 0, latest_charge: charge }
const completed = { ...checkout, status: 'complete', payment_status: 'paid', payment_intent: payment }
const input = { amountMinor: 2500, currency: 'EUR', description: 'Application fee', reference, mode: 'capture',
  returnUrl: 'https://forms.example.test/payments/checkout/return',
  customer: { email: 'private@example.test', name: 'Private respondent' },
} satisfies PaymentIntentInput

function fixture(initialKey = 'sk_test_fixtureCredential') {
  let credential = initialKey
  const fetch = vi.fn<PluginNetContext['fetch']>()
  const get = vi.fn(async (name: string) => name === 'webhook-secret' ? webhookSecret : credential)
  const provider = createStripeProvider({ fetch }, { get })
  return { fetch, get, provider, rotate(value: string) { credential = value }, account: () => provider.checkoutAccount({ mode: 'test' }, signal) }
}

test('exposes an editable WFX amount, localized description and payment mode in the builder catalog', () => {
  expect(paymentField.expressions).toEqual({ amount: 'money' })
  expect(paymentField.propsSchema.toJSONSchema()).toMatchObject({ properties: {
    amount: { 'x-wrongform-ui': 'expression' },
    description: { 'x-wrongform-ui': 'localized-text' },
    mode: { enum: ['capture', 'authorize'] },
  } })
  expect(paymentField.propsSchema.parse(paymentField.defaultProps)).toEqual(paymentField.defaultProps)
  expect(paymentField.normalize?.('untrusted payment input', paymentField.defaultProps)).toBeNull()
  expect(paymentField.isEmpty?.(null, paymentField.defaultProps)).toBe(false)
})

test('creates and repeats the exact hosted checkout request under one local payment reference', async () => {
  const { account, fetch, get } = fixture()
  fetch.mockImplementation(async () => Response.json(checkout))
  const stripe = await account()
  expect(fetch).not.toHaveBeenCalled()
  expect(get).toHaveBeenCalledWith('api-key')
  expect(manifest.permissions).toEqual(['network:api.stripe.com', 'secrets'])
  const expected = { intentId: id, client: { kind: 'redirect', url }, expiresAt: new Date(checkout.expires_at * 1000).toISOString() }
  await expect(stripe.createIntent(input, signal)).resolves.toEqual(expected)
  await expect(stripe.createIntent(input, signal)).resolves.toEqual(expected)
  expect(fetch.mock.calls[0]).toEqual(fetch.mock.calls[1])
  const [requestUrl, request] = fetch.mock.calls[0] ?? []
  expect(requestUrl).toBe(stripeApi)
  expect(request).toMatchObject({ method: 'POST', redirect: 'error', signal, headers: {
    Authorization: 'Bearer sk_test_fixtureCredential', 'Idempotency-Key': reference, 'Stripe-Version': '2026-11-18.endive',
    'Content-Type': 'application/x-www-form-urlencoded',
  } })
  expect(Object.fromEntries(request?.body instanceof URLSearchParams ? request.body : [])).toEqual({
    mode: 'payment', client_reference_id: reference, success_url: input.returnUrl, cancel_url: input.returnUrl,
    'payment_method_types[0]': 'card', 'adaptive_pricing[enabled]': 'false', 'payment_intent_data[capture_method]': 'automatic',
    'line_items[0][price_data][currency]': 'eur', 'line_items[0][price_data][unit_amount]': '2500',
    'line_items[0][price_data][product_data][name]': 'Application fee', 'line_items[0][quantity]': '1',
  })
  await stripe.createIntent({ ...input, mode: 'authorize' }, signal)
  const manual = fetch.mock.lastCall?.[1]?.body
  expect(manual instanceof URLSearchParams && manual.get('payment_intent_data[capture_method]')).toBe('manual')
})

test('allows only the fixed installation return path and the Stripe checkout URL for the actual session', async () => {
  const { account, fetch } = fixture()
  const stripe = await account()
  for (const returnUrl of ['http://forms.example.test/payments/checkout/return', 'https://forms.example.test/form',
    'https://forms.example.test/payments/checkout/return?session=ignored', 'https://user@forms.example.test/payments/checkout/return']) {
    await expect(stripe.createIntent({ ...input, returnUrl }, signal)).rejects.toThrow('Stripe Checkout')
  }
  expect(fetch).not.toHaveBeenCalled()
  for (const invalid of [{ url: url.replace('stripe.com', 'stripe.com.example.test') }, { url: url.replace(id, 'cs_test_other') },
    { amount_total: 1 }, { currency: 'usd' }, { livemode: true }, { client_reference_id: 'pmt_' + '2'.repeat(26) },
    { status: 'complete' }]) {
    fetch.mockResolvedValueOnce(Response.json({ ...checkout, ...invalid }))
    await expect(stripe.createIntent(input, signal)).rejects.toThrow('Stripe Checkout')
  }
  fetch.mockResolvedValueOnce(Response.json({ error: 'private upstream text' }, { status: 401 }))
  await expect(stripe.createIntent(input, signal)).rejects.toThrow(/^Stripe Checkout could not complete the request$/u)
})

test('returns only captured or capturable funds from the joined Checkout Session and PaymentIntent', async () => {
  const { account, fetch } = fixture()
  const stripe = await account()
  fetch.mockResolvedValueOnce(Response.json(completed))
  await expect(stripe.getIntent(id, signal)).resolves.toEqual({ status: 'captured', amountMinor: 2500, currency: 'EUR' })
  expect(fetch.mock.lastCall).toEqual([`${stripeApi}/${id}?expand%5B%5D=payment_intent.latest_charge`, expect.objectContaining({ redirect: 'error', signal })])
  fetch.mockResolvedValueOnce(Response.json({ ...completed, payment_status: 'unpaid',
    payment_intent: { ...payment, status: 'requires_capture', amount_received: 0, amount_capturable: 2500,
      latest_charge: { ...charge, captured: false, amount_captured: 0 } } }))
  await expect(stripe.getIntent(id, signal)).resolves.toEqual({ status: 'authorized', amountMinor: 2500, currency: 'EUR' })
  for (const state of [{ ...completed, status: 'open' }, { ...completed, payment_status: 'unpaid' },
    { ...completed, payment_intent: { ...payment, amount_received: 2499 } }, { ...completed, payment_intent: null },
    ...[{ amount_refunded: 1 }, { disputed: true }, { amount_captured: 2499 }].map(change =>
      ({ ...completed, payment_intent: { ...payment, latest_charge: { ...charge, ...change } } }))]) {
    fetch.mockResolvedValueOnce(Response.json(state))
    await expect(stripe.getIntent(id, signal)).resolves.toEqual({ status: 'pending', amountMinor: 0, currency: 'EUR' })
  }
  fetch.mockResolvedValueOnce(Response.json({ ...completed, status: 'expired', payment_intent: null }))
  await expect(stripe.getIntent(id, signal)).resolves.toEqual({ status: 'cancelled', amountMinor: 0, currency: 'EUR' })
  for (const rogue of [{ ...completed, id: 'cs_test_other' }, { ...completed, payment_intent: { ...payment, currency: 'usd' } }]) {
    fetch.mockResolvedValueOnce(Response.json(rogue))
    await expect(stripe.getIntent(id, signal)).rejects.toThrow('Stripe Checkout')
  }
  fetch.mockClear()
  await expect(stripe.getIntent('cs_live_fixtureOne', signal)).rejects.toThrow('Stripe Checkout')
  await expect(stripe.getIntent(id + '/other', signal)).rejects.toThrow('Stripe Checkout')
  expect(fetch).not.toHaveBeenCalled()
})

test('binds operations to the resolved API credential across secret rotation', async () => {
  const { account, fetch, rotate, provider } = fixture()
  const first = await account()
  expect(first.binding).toEqual(expect.stringMatching(/^[0-9a-f]{64}$/u))
  expect((await account()).binding).toBe(first.binding)
  await expect(provider.checkoutAccount({ mode: 'live' }, signal)).rejects.toThrow('Stripe Checkout')
  rotate('rk_test_rotated')
  const second = await account()
  expect(second.binding).not.toBe(first.binding)
  fetch.mockImplementation(async () => Response.json(checkout))
  await first.createIntent(input, signal)
  await second.createIntent(input, signal)
  expect(fetch.mock.calls.map(([, request]) => request?.headers)).toEqual([
    expect.objectContaining({ Authorization: 'Bearer sk_test_fixtureCredential' }),
    expect.objectContaining({ Authorization: 'Bearer rk_test_rotated' }),
  ])
})

test('uses a stable Stripe refund reference and checks pending refunds without creating another', async () => {
  const { account, fetch } = fixture()
  const stripe = await account()
  const refunds = stripe.refunds ?? expect.unreachable('Expected Stripe refunds')
  const providerRefund = { id: 're_fixtureOne', object: 'refund', amount: 1000, payment_intent: payment.id, currency: 'eur', status: 'pending' }
  const input = { reference: 'prf_' + '1'.repeat(26), amountMinor: 1000, currency: 'EUR' }
  fetch.mockResolvedValueOnce(Response.json(completed))
  await expect(refunds.refundable(id, signal)).resolves.toEqual({ capturedMinor: 2500, refundedMinor: 0, currency: 'EUR' })
  const nowPartiallyRefunded = { ...completed, payment_intent: { ...payment, latest_charge: { ...charge, amount_refunded: 2000 } } }
  fetch.mockResolvedValueOnce(Response.json(completed)).mockResolvedValueOnce(Response.json(providerRefund))
  fetch.mockResolvedValueOnce(Response.json(nowPartiallyRefunded)).mockResolvedValueOnce(Response.json(providerRefund))
  const pending = { status: 'pending', refundId: providerRefund.id, amountMinor: 1000, currency: 'EUR' }
  await expect(refunds.create(id, input, signal)).resolves.toEqual(pending)
  await expect(refunds.create(id, input, signal)).resolves.toEqual(pending)
  const creates = fetch.mock.calls.filter(([url]) => url === 'https://api.stripe.com/v1/refunds')
  expect(creates).toHaveLength(2)
  expect(creates[0]).toEqual(creates[1])
  const request = creates[0]?.[1]
  expect(request).toMatchObject({ method: 'POST', redirect: 'error', headers: { 'Idempotency-Key': input.reference } })
  expect(Object.fromEntries(request?.body instanceof URLSearchParams ? request.body : [])).toEqual({
    payment_intent: payment.id, amount: '1000', 'metadata[wrongform_refund_id]': input.reference,
  })
  fetch.mockResolvedValueOnce(Response.json(nowPartiallyRefunded)).mockResolvedValueOnce(Response.json({ ...providerRefund, status: 'succeeded' }))
  await expect(refunds.read(id, providerRefund.id, signal)).resolves.toEqual({ ...pending, status: 'succeeded' })
  expect(fetch.mock.lastCall?.[0]).toBe('https://api.stripe.com/v1/refunds/re_fixtureOne')
  expect(fetch.mock.lastCall?.[1]?.method).toBeUndefined()
  fetch.mockResolvedValueOnce(Response.json(completed)).mockResolvedValueOnce(Response.json({ ...providerRefund, payment_intent: 'pi_other' }))
  await expect(refunds.read(id, providerRefund.id, signal)).rejects.toThrow('Stripe Checkout')
})

const now = new Date('2026-12-17T12:00:00Z')
const deliveryId = 'evt_fixtureOne'
const webhook = {
  object: 'event', id: deliveryId, type: 'payment_intent.succeeded', livemode: false,
  data: { object: { object: 'payment_intent', id: payment.id } },
}

async function signedRequest(body: string, timestamp = now.getTime() / 1000, signedBody = body) {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(webhookSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(`${timestamp}.${signedBody}`)))
  const digest = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return new Request('https://forms.example.test/stripe', {
    method: 'POST', headers: { 'Stripe-Signature': `t=${timestamp},v1=${'0'.repeat(64)},v1=${digest}` }, body,
  })
}

test('requires a current signature on the exact bytes and checks the account mode before provider requests', async () => {
  const { provider, fetch } = fixture()
  const raw = JSON.stringify(webhook, null, 2)
  const timestamp = now.getTime() / 1000
  await expect(provider.handleWebhook?.(await signedRequest(raw + '\n', timestamp, raw), { mode: 'test' }, now)).resolves.toEqual({ kind: 'invalid' })
  await expect(provider.handleWebhook?.(await signedRequest(raw, timestamp - 301), { mode: 'test' }, now)).resolves.toEqual({ kind: 'invalid' })
  await expect(provider.handleWebhook?.(await signedRequest(raw, timestamp + 301), { mode: 'test' }, now)).resolves.toEqual({ kind: 'invalid' })
  await expect(provider.handleWebhook?.(await signedRequest(raw), { mode: 'live' }, now)).resolves.toEqual({ kind: 'invalid' })
  await expect(provider.handleWebhook?.(await signedRequest(JSON.stringify({ ...webhook, type: 'customer.created' })), { mode: 'test' }, now))
    .resolves.toEqual({ kind: 'ignored' })
  expect(fetch).not.toHaveBeenCalled()
})

test('resolves signed notifications to the original hosted checkout and re-reads current funds', async () => {
  const { provider, fetch, account } = fixture()
  const binding = (await account()).binding
  const list = { object: 'list', has_more: false, data: [{ id, payment_intent: payment.id }] }
  fetch.mockResolvedValueOnce(Response.json(list)).mockResolvedValueOnce(Response.json(completed))
  const result = await provider.handleWebhook?.(await signedRequest(JSON.stringify(webhook)), { mode: 'test' }, now)
  expect(result).toEqual({ kind: 'verified', status: 'captured', binding, deliveryId, paymentId: reference, providerIntentId: id,
    amountMinor: 2500, originalAmountMinor: 2500, currency: 'EUR' })
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    `${stripeApi}?payment_intent=${payment.id}&limit=2`, `${stripeApi}/${id}?expand%5B%5D=payment_intent.latest_charge`,
  ])
  const failureWebhook = { ...webhook, type: 'payment_intent.payment_failed' }
  fetch.mockResolvedValueOnce(Response.json(list)).mockResolvedValueOnce(Response.json(completed))
  await expect(provider.handleWebhook?.(await signedRequest(JSON.stringify(failureWebhook)), { mode: 'test' }, now))
    .resolves.toEqual({ kind: 'ignored' })
  fetch.mockResolvedValueOnce(Response.json(list)).mockResolvedValueOnce(Response.json({ ...completed, status: 'open', payment_status: 'unpaid',
    payment_intent: { ...payment, status: 'requires_payment_method', amount_received: 0, latest_charge: null } }))
  await expect(provider.handleWebhook?.(await signedRequest(JSON.stringify(failureWebhook)), { mode: 'test' }, now))
    .resolves.toMatchObject({ kind: 'verified', status: 'failed', amountMinor: 2500 })
  const refunded = { ...completed, payment_intent: { ...payment, latest_charge: { ...charge, amount_refunded: 400 } } }
  const refund = { ...webhook, type: 'charge.refunded', data: { object: { object: 'charge', payment_intent: payment.id } } }
  fetch.mockResolvedValueOnce(Response.json(list)).mockResolvedValueOnce(Response.json(refunded))
  await expect(provider.handleWebhook?.(await signedRequest(JSON.stringify(refund)), { mode: 'test' }, now))
    .resolves.toMatchObject({ kind: 'verified', status: 'refunded', amountMinor: 400 })
  fetch.mockResolvedValueOnce(Response.json(list)).mockResolvedValueOnce(Response.json({ ...refunded,
    payment_intent: { ...refunded.payment_intent, id: 'pi_different' } }))
  await expect(provider.handleWebhook?.(await signedRequest(JSON.stringify(refund)), { mode: 'test' }, now)).resolves.toEqual({ kind: 'ignored' })
})
