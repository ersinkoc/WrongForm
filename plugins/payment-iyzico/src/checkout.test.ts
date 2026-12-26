import type { PluginNetContext } from '@wrongform/plugin-sdk'
import { expect, test, vi } from 'vitest'
import { createIyzicoCheckout } from './checkout.js'

const credentials = { apiKey: 'fixture-key', secretKey: 'fixture-secret' }
const token = 'a5b67652-c24a-4347-b61e-6c957bf30f1b'
const quote = { reference: 'pmt_01HF7YAT00H2JB9MADD7CVFRYR', amountMinor: 525, currency: 'TRY' as const }
const checkoutUrl = 'https://sandbox-cpp.iyzipay.com/?token=' + token + '&lang=tr'
const initializeInput = {
  ...quote, locale: 'tr' as const, description: 'Application fee',
  callbackUrl: 'https://forms.example.test/payments/checkout/return',
  buyer: { id: 'fixture-buyer', name: 'Test', surname: 'Person', identityNumber: '00000000000',
    email: 'fixture@example.test', gsmNumber: '+905550000000', registrationAddress: 'Fixture Street',
    city: 'Istanbul', country: 'Turkey' },
  billingAddress: { contactName: 'Test Person', address: 'Fixture Street', city: 'Istanbul', country: 'Turkey' },
}
const result = {
  status: 'success', paymentStatus: 'SUCCESS', paymentId: '12345', currency: quote.currency,
  basketId: quote.reference, conversationId: quote.reference, paidPrice: '5.25000000', price: 5.25, token, fraudStatus: 1,
}
const signal = AbortSignal.timeout(5_000)
const encoder = new TextEncoder()
const fixtureKey = await crypto.subtle.importKey('raw', encoder.encode(credentials.secretKey),
  { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])

async function sign(message: string) {
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', fixtureKey, encoder.encode(message)))
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
}

function checkoutFixture(body: unknown) {
  const fetch = vi.fn<PluginNetContext['fetch']>(async () => Response.json(body))
  return { fetch, checkout: createIyzicoCheckout({ fetch }, 'sandbox', credentials) }
}

test('signs the exact UTF-8 bytes sent to iyzico and opens a verified hosted checkout', async () => {
  const { fetch, checkout } = checkoutFixture({
    status: 'success', conversationId: quote.reference, token, tokenExpireTime: 1800, paymentPageUrl: checkoutUrl,
    checkoutFormContent: '<script>ignored</script>', signature: await sign(quote.reference + ':' + token),
  })
  const input = { ...initializeInput, description: 'Başvuru ücreti' }
  await expect(checkout.initialize(input, signal)).resolves.toEqual({ token, paymentPageUrl: checkoutUrl, expiresInSeconds: 1800 })

  const [url, options] = fetch.mock.calls[0] ?? expect.unreachable('Expected an iyzico request')
  const path = '/payment/iyzipos/checkoutform/initialize/auth/ecom'
  expect(url).toBe('https://sandbox-api.iyzipay.com' + path)
  expect(options).toMatchObject({ method: 'POST', signal, redirect: 'error' })
  const headers = new Headers(options?.headers)
  const nonce = headers.get('x-iyzi-rnd') ?? expect.unreachable('Expected a nonce')
  const body = String(options?.body)
  expect(headers.get('content-type')).toBe('application/json')
  expect(atob(headers.get('authorization')?.replace(/^IYZWSv2 /u, '') ?? '')).toBe(
    'apiKey:fixture-key&randomKey:' + nonce + '&signature:' + await sign(nonce + path + body),
  )
  expect(JSON.parse(body)).toEqual({
    locale: 'tr', conversationId: quote.reference, basketId: quote.reference, currency: 'TRY', price: '5.25', paidPrice: '5.25',
    callbackUrl: input.callbackUrl, buyer: input.buyer, billingAddress: input.billingAddress,
    enabledInstallments: [1], basketItems: [{ id: quote.reference, name: input.description, itemType: 'VIRTUAL', category1: 'Services', price: '5.25' }],
  })
})

test.each([
  { paymentPageUrl: 'https://other.example.test/?token=' + token },
  { paymentPageUrl: 'https://cpp.iyzipay.com/?token=' + token },
  { paymentPageUrl: 'https://sandbox-cpp.iyzipay.com/?token=other' },
  { paymentPageUrl: checkoutUrl + '&token=other' },
  { paymentPageUrl: checkoutUrl + '&iframe=true' },
  { paymentPageUrl: checkoutUrl + '#fragment' },
  { conversationId: 'other', signature: await sign('other:' + token) },
  { tokenExpireTime: 0 },
  { signature: '0'.repeat(64) },
])('rejects invalid initialize results %j', async overrides => {
  const { checkout } = checkoutFixture({
    status: 'success', conversationId: quote.reference, token, tokenExpireTime: 1800, paymentPageUrl: checkoutUrl,
    signature: await sign(quote.reference + ':' + token), ...overrides,
  })
  await expect(checkout.initialize(initializeInput, signal)).rejects.toThrow('iyzico Checkout could not be verified')
})

test('uses the live API and a fresh nonce for each request', async () => {
  const fetch = vi.fn<PluginNetContext['fetch']>(async () => Response.json({
    status: 'success', conversationId: quote.reference, token, tokenExpireTime: 1800,
    paymentPageUrl: 'https://cpp.iyzipay.com/?token=' + token, signature: await sign(quote.reference + ':' + token),
  }))
  const checkout = createIyzicoCheckout({ fetch }, 'live', credentials)
  await Promise.all([checkout.initialize(initializeInput, signal), checkout.initialize(initializeInput, signal)])
  expect(fetch.mock.calls.map(([url]) => new URL(url).origin)).toEqual(['https://api.iyzipay.com', 'https://api.iyzipay.com'])
  expect(new Set(fetch.mock.calls.map(([, options]) => new Headers(options?.headers).get('x-iyzi-rnd'))).size).toBe(2)
})

test('does not contact the provider for a malformed buyer or callback', async () => {
  const { checkout, fetch } = checkoutFixture({})
  await expect(checkout.initialize({ ...initializeInput, buyer: { ...initializeInput.buyer, identityNumber: '' } }, signal)).rejects.toThrow()
  await expect(checkout.initialize({ ...initializeInput, callbackUrl: 'http://forms.example.test/return' }, signal)).rejects.toThrow()
  expect(fetch).not.toHaveBeenCalled()
})

test.each([[1, 'captured'], [0, 'pending'], [-1, 'failed']] as const)('uses the risk decision %s', async (fraudStatus, status) => {
  const signedFields = ['SUCCESS', result.paymentId, quote.currency, quote.reference, quote.reference, '5.25', '5.25', token]
  const { checkout, fetch } = checkoutFixture({ ...result, fraudStatus, signature: await sign(signedFields.join(':')) })
  await expect(checkout.retrieve({ ...quote, token, locale: 'tr' }, signal)).resolves.toEqual({ status, paymentId: '12345' })
  const [url, request] = fetch.mock.calls[0] ?? expect.unreachable('Expected an iyzico request')
  expect(url).toBe('https://sandbox-api.iyzipay.com/payment/iyzipos/checkoutform/auth/ecom/detail')
  expect(JSON.parse(String(request?.body))).toEqual({ locale: 'tr', conversationId: quote.reference, token })
})

test.each([
  { paidPrice: '5.26', paidText: '5.26', currency: 'TRY', basketId: quote.reference, returnedToken: token },
  { paidPrice: '5.25', paidText: '5.25', currency: 'EUR', basketId: quote.reference, returnedToken: token },
  { paidPrice: '5.25', paidText: '5.25', currency: 'TRY', basketId: 'other', returnedToken: token },
  { paidPrice: '5.25', paidText: '5.25', currency: 'TRY', basketId: quote.reference, returnedToken: 'other' },
])('rejects a correctly signed result for a different payment %j', async ({ paidPrice, paidText, currency, basketId, returnedToken }) => {
  const signedFields = ['SUCCESS', result.paymentId, currency, basketId, quote.reference, paidText, '5.25', returnedToken]
  const { checkout } = checkoutFixture({ ...result, currency, basketId, token: returnedToken, paidPrice, signature: await sign(signedFields.join(':')) })
  await expect(checkout.retrieve({ ...quote, token, locale: 'tr' }, signal)).rejects.toThrow('iyzico Checkout could not be verified')
})

test('rejects an unsigned success or a numeric amount that would round to the expected amount', async () => {
  const input = { ...quote, token, locale: 'tr' as const }
  await expect(checkoutFixture(result).checkout.retrieve(input, signal)).rejects.toThrow()
  const signature = await sign(['SUCCESS', result.paymentId, quote.currency, quote.reference, quote.reference, '5.25', '5.25', token].join(':'))
  const raw = JSON.stringify({ ...result, signature }).replace('"price":5.25', '"price":5.25000000000000000001')
  const transport = createIyzicoCheckout({ fetch: async () => new Response(raw) }, 'sandbox', credentials)
  await expect(transport.retrieve(input, signal)).rejects.toThrow()
})

test('keeps failure envelopes unconfirmed without exposing provider messages', async () => {
  const { checkout } = checkoutFixture({ status: 'failure', errorMessage: 'private value' })
  await expect(checkout.retrieve({ ...quote, token, locale: 'tr' }, signal)).resolves.toEqual({ status: 'unconfirmed' })
  await expect(checkout.initialize(initializeInput, signal)).rejects.toThrow('iyzico Checkout could not be verified')
})

test('does not retry after an ambiguous transport failure', async () => {
  const fetch = vi.fn<PluginNetContext['fetch']>().mockRejectedValue(new Error('private upstream details'))
  const checkout = createIyzicoCheckout({ fetch }, 'sandbox', credentials)
  await expect(checkout.initialize(initializeInput, signal)).rejects.toThrow(/^iyzico Checkout could not be verified$/u)
  expect(fetch).toHaveBeenCalledTimes(1)
})

const refund = {
  reference: 'prf_01HF7YAT00H2JB9MADD7CVFRYR', paymentId: '12345', locale: 'tr' as const, amountMinor: 125, currency: 'TRY' as const,
}

test('verifies a signed amount-based refund for the expected payment', async () => {
  const { checkout, fetch } = checkoutFixture({ status: 'success', paymentId: refund.paymentId, price: '1.250', currency: refund.currency,
    conversationId: refund.reference, signature: await sign([refund.paymentId, '1.25', refund.currency, refund.reference].join(':')) })
  await expect(checkout.refund(refund, signal)).resolves.toEqual({ reference: refund.reference, status: 'succeeded' })
  const [url, request] = fetch.mock.calls[0] ?? expect.unreachable('Expected an iyzico refund')
  expect(url).toBe('https://sandbox-api.iyzipay.com/v2/payment/refund')
  expect(JSON.parse(String(request?.body))).toEqual({
    locale: 'tr', paymentId: '12345', price: '1.25', currency: 'TRY', conversationId: refund.reference,
  })
})

test.each([
  { paymentId: '12346', price: '1.25', currency: 'TRY', conversationId: refund.reference },
  { paymentId: '12345', price: '1.26', currency: 'TRY', conversationId: refund.reference },
  { paymentId: '12345', price: '1.25', currency: 'EUR', conversationId: refund.reference },
  { paymentId: '12345', price: '1.25', currency: 'TRY', conversationId: 'prf_01HF7YAT00H2JB9MADD7CVFRYS' },
])('rejects a signed refund for another operation %j', async expected => {
  const { paymentId, price, currency, conversationId } = expected
  const { checkout, fetch } = checkoutFixture({ status: 'success', ...expected,
    signature: await sign([paymentId, price, currency, conversationId].join(':')) })
  await expect(checkout.refund(refund, signal)).rejects.toThrow('iyzico Checkout could not be verified')
  expect(fetch).toHaveBeenCalledTimes(1)
})

const ledgerInput = { ...quote, locale: 'tr' as const, paymentId: '12345' }
const ledgerRefund = { refundTxId: 12345001, refundPrice: 1.25, refundStatus: 1, currencyCode: 'TRY', refundConversationId: refund.reference }
const ledgerItem = { paidPrice: 5.25, refunds: [ledgerRefund] }
const ledgerPayment = { paymentId: 12345, paymentConversationId: quote.reference, basketId: quote.reference, paymentStatus: 1,
  fraudStatus: 1, currency: 'TRY', price: 5.25, paidPrice: 5.25, paymentRefundStatus: 'PARTIALLY_REFUNDED', itemTransactions: [ledgerItem] }

test('reads exact minor units and the original refund reference from the iyzico ledger', async () => {
  const { checkout } = checkoutFixture({ status: 'success', payments: [ledgerPayment] })
  await expect(checkout.refundLedger(ledgerInput, signal)).resolves.toEqual({
    refundedMinor: 125, entries: [{ refundId: refund.reference, amountMinor: 125 }],
  })
})

test.each([
  ['different basket', { basketId: 'pmt_01HF7YAT00H2JB9MADD7CVFRYS' }],
  ['cancelled payment', { cancels: [{ refundPrice: 5.25 }] }],
  ['multiple items', { itemTransactions: [ledgerItem, ledgerItem] }],
  ['duplicated refund', { itemTransactions: [{ ...ledgerItem, refunds: [ledgerRefund, ledgerRefund] }] }],
  ['unsettled refund', { itemTransactions: [{ ...ledgerItem, refunds: [{ ...ledgerRefund, refundStatus: 0 }] }] }],
  ['different refund currency', { itemTransactions: [{ ...ledgerItem, refunds: [{ ...ledgerRefund, currencyCode: 'EUR' }] }] }],
  ['inconsistent total', { paymentRefundStatus: 'TOTALLY_REFUNDED' }],
] as const)('rejects a refund ledger for %s', async (_label, payment) => {
  const { checkout } = checkoutFixture({ status: 'success', payments: [{ ...ledgerPayment, ...payment }] })
  await expect(checkout.refundLedger(ledgerInput, signal)).rejects.toThrow('iyzico Checkout could not be verified')
})

test('closes a rejected response and reports a cancelled request as cancelled', async () => {
  let cancelled = 0
  const controller = new AbortController()
  const fetch = vi.fn<PluginNetContext['fetch']>()
    .mockResolvedValueOnce(new Response(new ReadableStream({ cancel() { cancelled++ } }), { status: 503 }))
    .mockImplementationOnce(async () => { controller.abort(new Error('request was closed')); throw new Error('private network detail') })
  const checkout = createIyzicoCheckout({ fetch }, 'sandbox', credentials)
  await expect(checkout.initialize(initializeInput, signal)).rejects.toThrow()
  expect(cancelled).toBe(1)
  await expect(checkout.initialize(initializeInput, controller.signal)).rejects.toThrow('request was closed')
})
