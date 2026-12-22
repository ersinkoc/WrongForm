import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'webhooks', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Webhooks', tr: 'Webhook’lar' },
  description: { en: 'Send signed form events to HTTPS endpoints.', tr: 'İmzalı form olaylarını HTTPS uç noktalarına gönderir.' },
  contributes: [], permissions: ['webhooks:deliver'],
  entries: { server: './src/server.ts' },
})
