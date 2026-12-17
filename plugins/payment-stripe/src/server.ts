import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'
import type { PaymentCheckoutAccount, PaymentProviderDef, PaymentProviderWebhookResult, PluginNetContext, PluginSecretContext } from '@wrongform/plugin-sdk'
import { stripeConfig } from './config.js'
import type { StripeConfig } from './config.js'
import { paymentField } from './field.js'
import { signingSecret, verifyStripeEvent } from './webhook.js'

const stripeApi = 'https://api.stripe.com/v1/checkout/sessions'
const stripeRefunds = 'https://api.stripe.com/v1/refunds'
const stripeVersion = '2026-11-18.endive'
const currencies = [
  'AED', 'AUD', 'BGN', 'BRL', 'CAD', 'CHF', 'CZK', 'DKK', 'EUR', 'GBP', 'HKD', 'HUF', 'ILS', 'INR', 'JPY', 'KRW',
  'MXN', 'MYR', 'NOK', 'NZD', 'PLN', 'RON', 'SEK', 'SGD', 'THB', 'TRY', 'USD', 'ZAR',
] as const
const stableId = v.string().regex(/^pmt_[0-9A-HJKMNP-TV-Z]{26}$/u)
const presentmentCurrency = v.enum(currencies)
const stripeKey = v.string().max(512).regex(/^(?:sk|rk)_(?:test|live)_[A-Za-z0-9_]+$/u)
const sessionId = v.string().max(256).regex(/^cs_(?:test|live)_[A-Za-z0-9]+$/u)
const amount = v.number().int().min(0).max(999_999_999_999)
const currency = v.string().regex(/^[a-z]{3}$/u)
const paymentIntentId = v.string().max(256).regex(/^pi_[A-Za-z0-9]+$/u)
const refundId = v.string().max(256).regex(/^re_[A-Za-z0-9]+$/u)
const refundReference = v.string().regex(/^prf_[0-9A-HJKMNP-TV-Z]{26}$/u)
const refundReceipt = v.object({
  id: refundId,
  object: v.literal('refund'),
  payment_intent: paymentIntentId,
  amount: amount.positive(),
  currency,
  status: v.enum(['pending', 'requires_action', 'succeeded', 'failed', 'canceled']),
})
const stripeSession = v.object({
  id: sessionId,
  object: v.literal('checkout.session'),
  mode: v.literal('payment'),
  livemode: v.boolean(),
  currency,
  amount_total: amount,
  status: v.enum(['open', 'complete', 'expired']),
})
const newSession = stripeSession.extend({
  url: v.string().max(4096),
  expires_at: v.number().int().positive().max(253_402_300_799),
  client_reference_id: stableId,
})
const expandedPayment = stripeSession.extend({
  client_reference_id: v.string().nullable().optional(),
  payment_status: v.enum(['paid', 'unpaid', 'no_payment_required']),
  payment_intent: v.object({
    id: paymentIntentId,
    object: v.literal('payment_intent'),
    status: v.enum(['requires_payment_method', 'requires_confirmation', 'requires_action', 'processing', 'requires_capture', 'canceled', 'succeeded']),
    livemode: v.boolean(),
    currency,
    amount_received: amount,
    amount_capturable: amount,
    latest_charge: v.object({
      object: v.literal('charge'),
      currency,
      livemode: v.boolean(),
      paid: v.boolean(),
      captured: v.boolean(),
      amount_captured: amount,
      amount_refunded: amount,
      disputed: v.boolean(),
    }).nullable(),
  }).nullable(),
})

const checkoutEvent = v.object({ object: v.literal('checkout.session'), id: sessionId })
const intentEvent = v.object({ object: v.literal('payment_intent'), id: paymentIntentId })
const refundEvent = v.object({ object: v.literal('charge'), payment_intent: paymentIntentId })
const checkoutList = v.object({
  object: v.literal('list'), has_more: v.literal(false),
  data: v.array(v.object({ id: sessionId, payment_intent: paymentIntentId })).max(2),
})

const paymentNoticeData = v.strictObject({
  paymentId: stableId, submissionId: v.string().nullable(), amountMinor: amount.positive(), currency: v.string().regex(/^[A-Z]{3}$/u),
})

const installationReturn = v.string().max(512).refine(value => {
  const url = URL.parse(value)
  return url?.protocol === 'https:' && url.username === '' && url.password === ''
    && url.pathname === '/payments/checkout/return' && url.search === '' && url.hash === ''
}, 'Expected the installation checkout return address')

function providerFailure(): never {
  throw new Error('Stripe Checkout could not complete the request')
}

export function createStripeProvider(net: PluginNetContext, secrets: PluginSecretContext): PaymentProviderDef<StripeConfig> {
  async function checkoutAccount({ mode }: StripeConfig, signal: AbortSignal) {
    signal.throwIfAborted()
    const key = stripeKey.safeParse(await secrets.get('api-key'))
    if (!key.success || key.data.split('_')[1] !== mode) return providerFailure()
    const live = mode === 'live'
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key.data)))
    const binding = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
    const credentials = { Authorization: 'Bearer ' + key.data, 'Stripe-Version': stripeVersion }

    async function send(url: string, init: RequestInit) {
      try {
        const response = await net.fetch(url, { ...init, redirect: 'error' })
        if (!response.ok) {
          await response.body?.cancel()
          return providerFailure()
        }
        return await response.json()
      } catch {
        init.signal?.throwIfAborted()
        return providerFailure()
      }
    }

    async function readSession(id: string, requestSignal: AbortSignal) {
      if (!sessionId.safeParse(id).success || !id.startsWith(`cs_${mode}_`)) return providerFailure()
      const result = expandedPayment.safeParse(await send(`${stripeApi}/${id}?expand%5B%5D=payment_intent.latest_charge`, {
        headers: credentials, signal: requestSignal,
      }))
      if (!result.success || result.data.id !== id || result.data.livemode !== live) return providerFailure()
      const { payment_intent: payment, currency } = result.data
      if (payment && (payment.currency !== currency || payment.livemode !== live)) return providerFailure()
      const charge = payment?.latest_charge
      if (charge && (charge.currency !== currency || charge.livemode !== live)) return providerFailure()
      return result.data
    }

    async function capturedPayment(id: string, requestSignal: AbortSignal) {
      const session = await readSession(id, requestSignal)
      const payment = session.payment_intent
      const charge = payment?.latest_charge
      if (session.status !== 'complete' || session.payment_status !== 'paid' || payment?.status !== 'succeeded'
          || !charge?.paid || !charge.captured || charge.disputed || payment.amount_received !== session.amount_total
          || charge.amount_captured !== session.amount_total || charge.amount_refunded > charge.amount_captured) return null
      return { paymentIntentId: payment.id, currency: session.currency.toUpperCase(),
        capturedMinor: charge.amount_captured, refundedMinor: charge.amount_refunded }
    }

    function refundResult(raw: unknown, payment: NonNullable<Awaited<ReturnType<typeof capturedPayment>>>) {
      const result = refundReceipt.safeParse(raw)
      if (!result.success || result.data.payment_intent !== payment.paymentIntentId
          || result.data.currency.toUpperCase() !== payment.currency || result.data.amount > payment.capturedMinor) return providerFailure()
      const { id, amount, status } = result.data
      return { refundId: id, amountMinor: amount, currency: payment.currency,
        status: status === 'succeeded' ? 'succeeded' as const
          : status === 'failed' || status === 'canceled' ? 'failed' as const : 'pending' as const }
    }

    const account = {
      binding,
      refunds: {
        async refundable(id, requestSignal) {
          const payment = await capturedPayment(id, requestSignal)
          if (!payment) return null
          return { capturedMinor: payment.capturedMinor, refundedMinor: payment.refundedMinor, currency: payment.currency }
        },
        async create(id, input, requestSignal) {
          if (!refundReference.safeParse(input.reference).success || !amount.positive().safeParse(input.amountMinor).success) return providerFailure()
          const payment = await capturedPayment(id, requestSignal)
          if (!payment || input.currency !== payment.currency || input.amountMinor > payment.capturedMinor) return providerFailure()
          const result = refundResult(await send(stripeRefunds, {
            method: 'POST', signal: requestSignal,
            headers: { ...credentials, 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': input.reference },
            body: new URLSearchParams({ payment_intent: payment.paymentIntentId, amount: String(input.amountMinor),
              'metadata[wrongform_refund_id]': input.reference }),
          }), payment)
          if (result.amountMinor !== input.amountMinor) return providerFailure()
          return result
        },
        async read(id, selectedRefund, requestSignal) {
          if (!refundId.safeParse(selectedRefund).success) return providerFailure()
          const payment = await capturedPayment(id, requestSignal)
          if (!payment) return providerFailure()
          const result = refundResult(await send(`${stripeRefunds}/${selectedRefund}`, { headers: credentials, signal: requestSignal }), payment)
          if (result.refundId !== selectedRefund) return providerFailure()
          return result
        },
      },
      async createIntent(input, requestSignal) {
        const reference = stableId.safeParse(input.reference)
        const returnUrl = installationReturn.safeParse(input.returnUrl)
        const units = amount.positive().safeParse(input.amountMinor)
        const requestedCurrency = presentmentCurrency.safeParse(input.currency)
        if (!reference.success || !returnUrl.success || !units.success || !requestedCurrency.success) return providerFailure()
        const currency = requestedCurrency.data.toLowerCase()
        const parameters = new URLSearchParams({
          mode: 'payment', client_reference_id: reference.data, success_url: returnUrl.data, cancel_url: returnUrl.data,
          'payment_method_types[0]': 'card', 'adaptive_pricing[enabled]': 'false',
          'payment_intent_data[capture_method]': input.mode === 'authorize' ? 'manual' : 'automatic',
          'line_items[0][price_data][currency]': currency,
          'line_items[0][price_data][unit_amount]': String(units.data),
          'line_items[0][price_data][product_data][name]': input.description.trim().slice(0, 120) || 'Form payment',
          'line_items[0][quantity]': '1',
        })
        const result = newSession.safeParse(await send(stripeApi, {
          method: 'POST', signal: requestSignal,
          headers: { ...credentials, 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': reference.data },
          body: parameters,
        }))
        if (!result.success) return providerFailure()
        const session = result.data
        const url = URL.parse(session.url)
        if (session.status !== 'open' || session.livemode !== live || !session.id.startsWith(`cs_${mode}_`)
            || session.client_reference_id !== reference.data || session.amount_total !== units.data || session.currency !== currency
            || url?.origin !== 'https://checkout.stripe.com' || url.username !== '' || url.password !== ''
            || url.pathname !== '/c/pay/' + session.id || url.search !== '') return providerFailure()
        return { intentId: session.id, client: { kind: 'redirect', url: url.href }, expiresAt: new Date(session.expires_at * 1000).toISOString() }
      },
      async getIntent(id, requestSignal) {
        const { status, currency, amount_total, payment_status, payment_intent } = await readSession(id, requestSignal)
        const pending = { status: 'pending', amountMinor: 0, currency: currency.toUpperCase() } as const
        if (status === 'expired' || payment_intent?.status === 'canceled') return { ...pending, status: 'cancelled' }
        if (status !== 'complete' || !payment_intent) return pending
        const charge = payment_intent.latest_charge
        if (!charge?.paid || charge.disputed || charge.amount_refunded > 0) return pending
        if (payment_intent.status === 'succeeded' && payment_status === 'paid' && charge.captured
            && charge.amount_captured === amount_total && payment_intent.amount_received === amount_total) {
          return { ...pending, status: 'captured', amountMinor: payment_intent.amount_received }
        }
        if (payment_intent.status === 'requires_capture' && !charge.captured && payment_intent.amount_capturable === amount_total) {
          return { ...pending, status: 'authorized', amountMinor: payment_intent.amount_capturable }
        }
        return pending
      },
    } satisfies PaymentCheckoutAccount
    return {
      ...account,
      async notification(event: NonNullable<Awaited<ReturnType<typeof verifyStripeEvent>>>, requestSignal: AbortSignal): Promise<PaymentProviderWebhookResult> {
        const object = event.data.object
        let id: string | undefined
        let expectedIntent: string | undefined
        let status: 'captured' | 'failed' | 'refunded'
        switch (event.type) {
          case 'checkout.session.completed':
          case 'checkout.session.async_payment_failed':
            id = checkoutEvent.safeParse(object).data?.id
            status = event.type === 'checkout.session.completed' ? 'captured' : 'failed'
            break
          case 'payment_intent.succeeded':
          case 'payment_intent.payment_failed':
            expectedIntent = intentEvent.safeParse(object).data?.id
            status = event.type === 'payment_intent.succeeded' ? 'captured' : 'failed'
            break
          case 'charge.refunded':
            expectedIntent = refundEvent.safeParse(object).data?.payment_intent
            status = 'refunded'
            break
          default:
            return { kind: 'ignored' }
        }
        if (expectedIntent) {
          const query = new URLSearchParams({ payment_intent: expectedIntent, limit: '2' })
          const lookup = checkoutList.safeParse(await send(`${stripeApi}?${query}`, { headers: credentials, signal: requestSignal }))
          const [selected, other] = lookup.success ? lookup.data.data : []
          if (!lookup.success || other) return providerFailure()
          if (selected?.payment_intent === expectedIntent) id = selected.id
        }
        if (!id) return { kind: 'ignored' }
        const session = await readSession(id, requestSignal)
        const paymentId = stableId.safeParse(session.client_reference_id).data
        const payment = session.payment_intent
        if (!paymentId || !payment || (expectedIntent && payment.id !== expectedIntent)) return { kind: 'ignored' }
        const charge = payment.latest_charge
        let units = 0
        if (status === 'failed' && (payment.status === 'requires_payment_method' || payment.status === 'canceled')
            && payment.amount_received === 0) units = session.amount_total
        if (status !== 'failed' && session.status === 'complete' && payment.status === 'succeeded' && session.payment_status === 'paid'
            && charge?.paid && charge.captured && payment.amount_received === session.amount_total
            && charge.amount_captured === session.amount_total) {
          if (status === 'captured' && !charge.disputed && charge.amount_refunded === 0) units = payment.amount_received
          if (status === 'refunded' && charge.amount_refunded <= session.amount_total) units = charge.amount_refunded
        }
        if (!units) return { kind: 'ignored' }
        return { kind: 'verified', status, binding, paymentId, providerIntentId: id, deliveryId: event.id,
          amountMinor: units, originalAmountMinor: session.amount_total, currency: session.currency.toUpperCase() }
      },
    }
  }

  return {
    name: 'checkout',
    configSchema: stripeConfig,
    currencies,
    runtimeComponent: 'hosted-checkout',
    checkoutAccount,
    async handleWebhook(request, config, now) {
      const secret = signingSecret.safeParse(await secrets.get('webhook-secret'))
      if (!secret.success) return { kind: 'invalid' }
      const event = await verifyStripeEvent(request, secret.data, now)
      if (!event || event.livemode !== (config.mode === 'live')) return { kind: 'invalid' }
      const account = await checkoutAccount(config, request.signal)
      return account.notification(event, request.signal)
    },
  }
}

export default defineServer(ctx => {
  ctx.fields.register(paymentField)
  for (const status of ['captured', 'failed', 'refunded']) ctx.events.define(`payment.${status}`, 1, paymentNoticeData)
  ctx.paymentProviders.register(createStripeProvider({
    fetch: (url, init) => ctx.net.fetch(url, init),
  }, {
    get: name => ctx.secrets.get(name),
  }))
})
