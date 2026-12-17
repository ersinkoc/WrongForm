import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'
import type { PaymentCheckoutAccount, PaymentProviderDef, PluginNetContext, PluginSecretContext } from '@wrongform/plugin-sdk'
import { createIyzicoCheckout, checkoutQuoteSchema, checkoutTokenSchema, parseHostedNotification } from './checkout.js'
import { iyzicoConfig } from './config.js'
import type { IyzicoConfig } from './config.js'
import { paymentField } from './field.js'
import { buyerFieldLabels, validatedBuyer } from './buyer.js'

const intentLocator = v.tuple([
  checkoutQuoteSchema.shape.reference, checkoutTokenSchema, checkoutQuoteSchema.shape.currency,
  v.string().regex(/^[1-9]\d{0,11}$/u),
])
const paymentNoticeData = v.strictObject({
  paymentId: checkoutQuoteSchema.shape.reference, submissionId: v.string().nullable(),
  amountMinor: checkoutQuoteSchema.shape.amountMinor, currency: checkoutQuoteSchema.shape.currency,
})
const encoder = new TextEncoder()

function unavailable(): never {
  throw new Error('iyzico Checkout is unavailable')
}

function checkoutLocator(reference: string, token: string, currency: string, amountMinor: number) {
  return [reference, token, currency, String(amountMinor)].join('.')
}

async function digestString(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function createIyzicoProvider(net: PluginNetContext, secrets: Pick<PluginSecretContext, 'get'>): PaymentProviderDef<IyzicoConfig> {
  async function openCheckout({ mode, language }: IyzicoConfig, signal: AbortSignal) {
    signal.throwIfAborted()
    const [apiKey, secretKey] = await Promise.all([secrets.get(`${mode}-api-key`), secrets.get(`${mode}-secret-key`)])
    if (!apiKey || !secretKey) return unavailable()
    const binding = await digestString(JSON.stringify([mode, language, apiKey, secretKey]))
    return { binding, checkout: createIyzicoCheckout(net, mode, { apiKey, secretKey }) }
  }

  return {
    name: 'checkout', configSchema: iyzicoConfig, runtimeComponent: 'payment',
    currencies: ['TRY', 'USD', 'EUR', 'GBP', 'NOK', 'CHF'],
    checkoutDataKeys: Object.keys(buyerFieldLabels), checkoutDataSchema: validatedBuyer,
    async checkoutAccount(config, signal): Promise<PaymentCheckoutAccount> {
      const { binding, checkout } = await openCheckout(config, signal)
      const { language } = config
      return {
        binding, createIsIdempotent: false,
        async createIntent(input, signal) {
          const quote = checkoutQuoteSchema.parse({ reference: input.reference, currency: input.currency,
            amountMinor: input.amountMinor, locale: language })
          const callback = input.returnUrl && URL.parse(input.returnUrl)
          if (input.mode !== 'capture' || !callback || callback.pathname !== '/payments/checkout/return'
              || callback.search || callback.hash) return unavailable()
          const { buyer_name: name, buyer_surname: surname, identity_number: identityNumber, email, phone, address, city, country }
            = validatedBuyer.parse(input.checkoutData)
          const hosted = await checkout.initialize({
            ...quote, description: input.description, callbackUrl: callback.href,
            buyer: { id: quote.reference, name, surname, identityNumber, email, gsmNumber: phone, registrationAddress: address, city, country },
            billingAddress: { contactName: name + ' ' + surname, address, city, country },
          }, signal)
          return {
            intentId: checkoutLocator(quote.reference, hosted.token, quote.currency, quote.amountMinor),
            client: { kind: 'redirect', url: hosted.paymentPageUrl }, expiresAt: new Date(Date.now() + hosted.expiresInSeconds * 1000).toISOString(),
          }
        },
        async getIntent(intentId, signal) {
          const [reference, token, currency, amount] = intentLocator.parse(intentId.split('.'))
          const amountMinor = Number(amount)
          const result = await checkout.retrieve({ reference, token, currency, amountMinor, locale: language }, signal)
          return { status: result.status === 'unconfirmed' ? 'pending' : result.status, currency, amountMinor }
        },
      }
    },
    async handleWebhook(request, config) {
      const notification = await parseHostedNotification(request)
      if (!notification) return { kind: 'invalid' }
      const { binding, checkout } = await openCheckout(config, request.signal)
      if (!await checkout.verifyNotification(notification)) return { kind: 'invalid' }
      const { iyziEventType, iyziPaymentId, paymentConversationId: paymentId, token, status } = notification
      if (iyziEventType !== 'CHECKOUT_FORM_AUTH' || (status !== 'SUCCESS' && status !== 'FAILURE')) return { kind: 'ignored' }

      const result = await checkout.readCheckout({ reference: paymentId, token, locale: config.language }, request.signal)
      if (status === 'SUCCESS' && (result.status === 'unconfirmed' || result.status === 'pending')) return unavailable()
      if (result.status !== (status === 'SUCCESS' ? 'captured' : 'failed') || result.paymentId !== iyziPaymentId) return { kind: 'ignored' }
      const { amountMinor, currency } = result
      return {
        kind: 'verified', binding, deliveryId: await digestString(notification.signature), paymentId,
        providerIntentId: checkoutLocator(paymentId, token, currency, amountMinor),
        status: result.status, currency, amountMinor, originalAmountMinor: amountMinor,
      }
    },
  }
}

export default defineServer(ctx => {
  ctx.fields.register(paymentField)
  for (const status of ['captured', 'failed']) ctx.events.define(`payment.${status}`, 1, paymentNoticeData)
  ctx.paymentProviders.register(createIyzicoProvider({
    fetch: (url, init) => ctx.net.fetch(url, init),
  }, {
    get: name => ctx.secrets.get(name),
  }))
})
