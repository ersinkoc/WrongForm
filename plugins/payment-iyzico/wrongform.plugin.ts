import { definePlugin } from '@wrongform/plugin-sdk'
import { iyzicoConfig } from './src/config.js'

export default definePlugin({
  id: 'payment-iyzico', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'iyzico Checkout', tr: 'iyzico Ödeme' },
  description: { en: 'Accept payments on the iyzico hosted Checkout Form.',
    tr: 'iyzico ödeme sayfasında ödeme alın.' },
  contributes: ['fields', 'paymentProviders'], permissions: ['network:api.iyzipay.com', 'network:sandbox-api.iyzipay.com', 'secrets'],
  configScope: 'tenant', config: iyzicoConfig,
  secrets: [
    { name: 'sandbox-api-key', scope: 'tenant', label: { en: 'Sandbox API key', tr: 'Sandbox API anahtarı' } },
    { name: 'sandbox-secret-key', scope: 'tenant', label: { en: 'Sandbox secret key', tr: 'Sandbox gizli anahtarı' } },
    { name: 'live-api-key', scope: 'tenant', label: { en: 'Live API key', tr: 'Canlı API anahtarı' } },
    { name: 'live-secret-key', scope: 'tenant', label: { en: 'Live secret key', tr: 'Canlı gizli anahtar' } },
  ],
  entries: { server: './src/server.ts', builder: './src/builder.ts', runtime: './src/runtime.tsx' },
})
