import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'
import type { PaymentCheckoutAccount, PaymentProviderDef, PluginNetContext, PluginSecretContext } from '@wrongform/plugin-sdk'
import { createIyzicoCheckout, checkoutQuoteSchema, checkoutTokenSchema } from './checkout.js'
import { iyzicoConfig } from './config.js'
import type { IyzicoConfig } from './config.js'
import { paymentField } from './field.js'
import { buyerFieldLabels, validatedBuyer } from './buyer.js'

const intentLocator = v.tuple([
  checkoutQuoteSchema.shape.reference, checkoutTokenSchema, checkoutQuoteSchema.shape.currency,
  v.string().regex(/^[1-9]\d{0,11}$/u),
])
const encoder = new TextEncoder()

function unavailable(): never {
  throw new Error('iyzico Checkout is unavailable')
}

export function createIyzicoProvider(net: PluginNetContext, secrets: Pick<PluginSecretContext, 'get'>): PaymentProviderDef<IyzicoConfig> {
  return {
    name: 'checkout', configSchema: iyzicoConfig, runtimeComponent: 'payment',
    currencies: ['TRY', 'USD', 'EUR', 'GBP', 'NOK', 'CHF'],
    checkoutDataKeys: Object.keys(buyerFieldLabels), checkoutDataSchema: validatedBuyer,
    async checkoutAccount({ mode, language }, signal): Promise<PaymentCheckoutAccount> {
      signal.throwIfAborted()
      const [apiKey, secretKey] = await Promise.all([secrets.get(`${mode}-api-key`), secrets.get(`${mode}-secret-key`)])
      if (!apiKey || !secretKey) return unavailable()
      const digest = await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify([mode, language, apiKey, secretKey])))
      const binding = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
      const checkout = createIyzicoCheckout(net, mode, { apiKey, secretKey })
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
            intentId: [quote.reference, hosted.token, quote.currency, String(quote.amountMinor)].join('.'),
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
  }
}

export default defineServer(ctx => {
  ctx.fields.register(paymentField)
  ctx.paymentProviders.register(createIyzicoProvider({
    fetch: (url, init) => ctx.net.fetch(url, init),
  }, {
    get: name => ctx.secrets.get(name),
  }))
})
