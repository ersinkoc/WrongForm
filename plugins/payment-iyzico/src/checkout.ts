import { v } from '@oxog/vld'
import type { PluginNetContext } from '@wrongform/plugin-sdk'

const environments = {
  sandbox: { api: 'https://sandbox-api.iyzipay.com', checkout: 'https://sandbox-cpp.iyzipay.com' },
  live: { api: 'https://api.iyzipay.com', checkout: 'https://cpp.iyzipay.com' },
} as const
const initializePath = '/payment/iyzipos/checkoutform/initialize/auth/ecom'
const retrievePath = '/payment/iyzipos/checkoutform/auth/ecom/detail'
const refundPath = '/v2/payment/refund'
const reportPath = '/v2/reporting/payment/details'
const maximumMinor = 999_999_999_999
const encoder = new TextEncoder()

const credentialsSchema = v.strictObject({
  apiKey: v.string().min(1).max(512).regex(/^[A-Za-z0-9._-]+$/u),
  secretKey: v.string().min(1).max(512),
})
const reference = v.string().regex(/^pmt_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const refundReference = v.string().regex(/^prf_[0-9A-HJKMNP-TV-Z]{26}$/u)
const paymentId = v.string().regex(/^\d{1,64}$/u)
export const checkoutTokenSchema = v.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/u)
const currency = v.enum(['TRY', 'USD', 'EUR', 'GBP', 'NOK', 'CHF'])
const label = v.string().min(1).max(250)
const address = v.string().min(1).max(1024)
export const checkoutQuoteSchema = v.strictObject({
  reference, currency, amountMinor: v.number().int().min(1).max(maximumMinor), locale: v.enum(['tr', 'en']),
})
const initializeInputSchema = checkoutQuoteSchema.extend({
  description: label,
  callbackUrl: v.string().max(512).url(),
  buyer: v.strictObject({
    id: v.string().min(1).max(128), name: label, surname: label,
    identityNumber: v.string().min(1).max(32), email: v.string().max(254).email(),
    gsmNumber: v.string().regex(/^\+[1-9]\d{6,14}$/u),
    registrationAddress: address, city: label, country: label, zipCode: v.string().min(1).max(32).optional(),
  }),
  billingAddress: v.strictObject({
    contactName: label, address, city: label, country: label, zipCode: v.string().min(1).max(32).optional(),
  }),
})
const retrieveInputSchema = checkoutQuoteSchema.extend({ token: checkoutTokenSchema })
const checkoutLookupSchema = checkoutQuoteSchema.pick({ reference: true, locale: true }).extend({ token: checkoutTokenSchema })
const refundInputSchema = checkoutQuoteSchema.extend({ reference: refundReference, paymentId })
const signatureHex = v.string().regex(/^[a-f0-9]{64}$/iu)
const notificationWord = v.string().regex(/^[A-Z_]{1,48}$/u)
const hostedNotification = v.object({
  iyziEventType: notificationWord, iyziPaymentId: paymentId, token: checkoutTokenSchema,
  paymentConversationId: reference, status: notificationWord,
})
const initializeResponse = v.object({
  status: v.literal('success'), conversationId: reference, token: checkoutTokenSchema, signature: signatureHex,
  paymentPageUrl: v.string().max(2048).url(), tokenExpireTime: v.number().int().min(1).max(86_400),
})
const decimal = v.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2}0{0,14})?$/u)
const retrieveResponse = v.object({
  status: v.literal('success'), conversationId: reference, basketId: reference, token: checkoutTokenSchema, signature: signatureHex,
  paymentStatus: v.enum(['SUCCESS', 'FAILURE']), paymentId,
  currency, fraudStatus: v.union([v.literal(-1), v.literal(0), v.literal(1)]), price: decimal, paidPrice: decimal,
})
const refundResponse = v.object({
  status: v.literal('success'), conversationId: refundReference, paymentId, price: decimal, currency, signature: signatureHex,
})
const reportedRefund = v.object({
  refundTxId: paymentId, refundConversationId: v.string().max(512).nullish(),
  refundPrice: decimal, refundStatus: v.literal(1), currencyCode: currency,
})
const paymentReport = v.object({
  status: v.literal('success'),
  payments: v.tuple([v.object({
    paymentId, paymentConversationId: reference, basketId: reference, paymentStatus: v.literal(1), fraudStatus: v.literal(1),
    currency, price: decimal, paidPrice: decimal,
    paymentRefundStatus: v.enum(['NOT_REFUNDED', 'PARTIALLY_REFUNDED', 'TOTALLY_REFUNDED']),
    cancels: v.array(v.unknown()).max(0).nullish(),
    itemTransactions: v.tuple([v.object({ paidPrice: decimal, refunds: v.array(reportedRefund).max(10_000).nullish() })]),
  })]),
})
const reportInput = checkoutQuoteSchema.extend({ paymentId })
const exactFields = new Set(['price', 'paidPrice', 'refundPrice', 'paymentId', 'refundTxId'])
const failureResponse = v.object({ status: v.literal('failure') })

function providerFailure(): never {
  throw new Error('iyzico Checkout could not be verified')
}

function encodeHex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

function verifySignature(key: CryptoKey, signature: string, message: string) {
  const bytes = Uint8Array.from({ length: 32 }, (_, index) => Number.parseInt(signature.slice(index * 2, index * 2 + 2), 16))
  return crypto.subtle.verify('HMAC', key, bytes, encoder.encode(message))
}

export async function parseHostedNotification(request: Request) {
  const signature = signatureHex.safeParse(request.headers.get('x-iyz-signature-v3'))
  if (!signature.success) return
  let raw: unknown
  try {
    raw = JSON.parse(await request.text(), (key, value: unknown, context?: { readonly source?: string }): unknown =>
      key === 'iyziPaymentId' && typeof value === 'number' ? context?.source : value)
  } catch {
    return
  }
  const notification = hostedNotification.safeParse(raw)
  if (!notification.success) return
  return { ...notification.data, signature: signature.data.toLowerCase() }
}

function normalizePrice(price: string) {
  return price.includes('.') ? price.replace(/0+$/u, '').replace(/\.$/u, '') : price
}

function toMinor(price: string) {
  const [whole, fraction = ''] = normalizePrice(price).split('.')
  return Number(whole + fraction.padEnd(2, '0'))
}

function toDecimal(units: number) {
  const digits = String(units).padStart(3, '0')
  return digits.slice(0, -2) + '.' + digits.slice(-2)
}

export function createIyzicoCheckout(net: PluginNetContext, mode: keyof typeof environments,
  credentials: v.infer<typeof credentialsSchema>) {
  const { api, checkout } = environments[mode]
  const { apiKey, secretKey } = credentialsSchema.parse(credentials)
  const signingKey = crypto.subtle.importKey('raw', encoder.encode(secretKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])

  async function send(path: typeof initializePath | typeof retrievePath | typeof refundPath | typeof reportPath,
    signal: AbortSignal, payload: object | URLSearchParams): Promise<unknown> {
    try {
      const read = payload instanceof URLSearchParams
      const body = read ? '' : JSON.stringify(payload)
      const nonce = encodeHex(crypto.getRandomValues(new Uint8Array(16)))
      const digest = await crypto.subtle.sign('HMAC', await signingKey, encoder.encode(nonce + path + body))
      const authorization = btoa('apiKey:' + apiKey + '&randomKey:' + nonce + '&signature:' + encodeHex(new Uint8Array(digest)))
      const response = await net.fetch(api + path + (read ? '?' + payload : ''), {
        method: read ? 'GET' : 'POST', signal, redirect: 'error', ...(read ? {} : { body }), headers: {
        Authorization: 'IYZWSv2 ' + authorization, 'X-Iyzi-Rnd': nonce, 'Content-Type': 'application/json',
      } })
      if (!response.ok) {
        await response.body?.cancel().catch(() => {})
        return providerFailure()
      }
      // Preserve exact decimal amounts and numeric identifiers from the original JSON.
      return JSON.parse(await response.text(), (key, value: unknown, context?: { readonly source?: string }): unknown =>
        typeof value === 'number' && exactFields.has(key) ? context?.source : value)
    } catch {
      signal.throwIfAborted()
      return providerFailure()
    }
  }

  async function readCheckout(input: v.infer<typeof checkoutLookupSchema>, signal: AbortSignal) {
    const parsed = checkoutLookupSchema.safeParse(input)
    if (!parsed.success) return providerFailure()
    const { reference, token, locale } = parsed.data
    const raw = await send(retrievePath, signal, { locale, conversationId: reference, token })
    if (failureResponse.safeParse(raw).success) return { status: 'unconfirmed' as const }
    const response = retrieveResponse.safeParse(raw)
    if (!response.success) return providerFailure()
    const result = response.data
    const amountMinor = toMinor(result.price)
    if (result.conversationId !== reference || result.basketId !== reference || result.token !== token ||
        amountMinor <= 0 || toMinor(result.paidPrice) !== amountMinor ||
        !await verifySignature(await signingKey, result.signature, [
          result.paymentStatus, result.paymentId, result.currency, result.basketId, result.conversationId,
          normalizePrice(result.paidPrice), normalizePrice(result.price), token,
        ].join(':'))) return providerFailure()
    const status = result.paymentStatus === 'FAILURE' || result.fraudStatus === -1 ? 'failed' :
      result.fraudStatus === 0 ? 'pending' : 'captured'
    return { status, paymentId: result.paymentId, currency: result.currency, amountMinor } as const
  }

  return {
    readCheckout,
    async refundLedger(input: v.infer<typeof reportInput>, signal: AbortSignal) {
      const { locale, paymentId, reference, currency, amountMinor } = reportInput.parse(input)
      const response = paymentReport.safeParse(await send(reportPath, signal, new URLSearchParams({ locale, paymentId })))
      if (!response.success) return providerFailure()
      const [payment] = response.data.payments
      const [item] = payment.itemTransactions
      if (payment.paymentId !== paymentId || payment.paymentConversationId !== reference || payment.basketId !== reference ||
          payment.currency !== currency || [payment.price, payment.paidPrice, item.paidPrice].some(price => toMinor(price) !== amountMinor)) {
        return providerFailure()
      }

      const seen = new Set<string>()
      let refundedMinor = 0
      const entries = (item.refunds ?? []).map(refund => {
        const amount = toMinor(refund.refundPrice)
        if (refund.currencyCode !== currency || amount <= 0 || seen.has(refund.refundTxId)) return providerFailure()
        seen.add(refund.refundTxId)
        refundedMinor += amount
        if (refundedMinor > amountMinor) return providerFailure()
        return { refundId: refund.refundConversationId, amountMinor: amount }
      })
      const expectedStatus = refundedMinor === 0 ? 'NOT_REFUNDED' : refundedMinor === amountMinor ? 'TOTALLY_REFUNDED' : 'PARTIALLY_REFUNDED'
      if (payment.paymentRefundStatus !== expectedStatus) return providerFailure()
      return { refundedMinor, entries }
    },

    async verifyNotification(notification: NonNullable<Awaited<ReturnType<typeof parseHostedNotification>>>) {
      const { signature, iyziEventType, iyziPaymentId, token, paymentConversationId, status } = notification
      return verifySignature(await signingKey, signature, secretKey + iyziEventType + iyziPaymentId + token + paymentConversationId + status)
    },

    async initialize(input: v.infer<typeof initializeInputSchema>, signal: AbortSignal) {
      const parsed = initializeInputSchema.safeParse(input)
      if (!parsed.success) return providerFailure()
      const { amountMinor, currency, reference, locale, description, buyer, billingAddress } = parsed.data
      const callbackUrl = new URL(parsed.data.callbackUrl)
      if (callbackUrl.protocol !== 'https:' || callbackUrl.username || callbackUrl.password || callbackUrl.hash) return providerFailure()
      const price = toDecimal(amountMinor)
      const response = initializeResponse.safeParse(await send(initializePath, signal, {
        locale, currency, price, paidPrice: price, conversationId: reference, basketId: reference,
        callbackUrl: callbackUrl.href, buyer, billingAddress, enabledInstallments: [1],
        basketItems: [{ id: reference, name: description, price, itemType: 'VIRTUAL', category1: 'Services' }],
      }))
      if (!response.success) return providerFailure()
      const { conversationId, token, signature, paymentPageUrl, tokenExpireTime } = response.data
      const page = new URL(paymentPageUrl)
      if (conversationId !== reference || page.origin !== checkout || page.pathname !== '/' ||
          page.username || page.password || page.hash || page.searchParams.has('iframe') ||
          page.searchParams.getAll('token').length !== 1 || page.searchParams.get('token') !== token ||
          !await verifySignature(await signingKey, signature, conversationId + ':' + token)) return providerFailure()
      return { token, paymentPageUrl: page.href, expiresInSeconds: tokenExpireTime }
    },

    async retrieve(input: v.infer<typeof retrieveInputSchema>, signal: AbortSignal) {
      const parsed = retrieveInputSchema.safeParse(input)
      if (!parsed.success) return providerFailure()
      const { reference, token, locale, currency, amountMinor } = parsed.data
      const result = await readCheckout({ reference, token, locale }, signal)
      if (result.status === 'unconfirmed') return result
      if (result.currency !== currency || result.amountMinor !== amountMinor) return providerFailure()
      return { status: result.status, paymentId: result.paymentId }
    },

    async refund(input: v.infer<typeof refundInputSchema>, signal: AbortSignal) {
      const parsed = refundInputSchema.safeParse(input)
      if (!parsed.success) return providerFailure()
      const { amountMinor, currency, reference, paymentId, locale } = parsed.data
      const response = refundResponse.safeParse(await send(refundPath, signal, {
        paymentId, locale, currency, conversationId: reference, price: toDecimal(amountMinor),
      }))
      if (!response.success) return providerFailure()
      const result = response.data
      if (result.paymentId !== paymentId || result.conversationId !== reference ||
          result.currency !== currency || toMinor(result.price) !== amountMinor ||
          !await verifySignature(await signingKey, result.signature, [
            result.paymentId, normalizePrice(result.price), result.currency, result.conversationId,
          ].join(':'))) return providerFailure()
      return { reference, status: 'succeeded' as const }
    },
  }
}
