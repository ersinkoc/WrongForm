import { definePlugin } from '@wrongform/plugin-sdk'
import { stripeConfig } from './src/config.js'

export default definePlugin({
  id: 'payment-stripe', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Stripe Checkout', tr: 'Stripe Ödeme' },
  description: { en: 'Accept payments and card authorizations on Stripe-hosted Checkout.',
    tr: 'Stripe ödeme sayfasında kartla tahsilat ve provizyon alın.' },
  contributes: ['fields', 'paymentProviders'], permissions: ['network:api.stripe.com', 'secrets'],
  configScope: 'tenant', config: stripeConfig,
  secrets: [
    { name: 'api-key', scope: 'tenant', label: { en: 'Stripe API key', tr: 'Stripe API anahtarı' } },
    { name: 'webhook-secret', scope: 'tenant', label: { en: 'Stripe webhook signing secret', tr: 'Stripe webhook imza anahtarı' } },
  ],
  entries: { server: './src/server.ts', builder: './src/builder.ts', runtime: './src/runtime.tsx' },
})
