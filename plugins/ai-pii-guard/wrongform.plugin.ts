import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'ai-pii-guard', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'AI response privacy', tr: 'AI yanıt gizliliği' },
  description: { en: 'Mask or block sensitive response data before AI generation.', tr: 'AI üretiminden önce hassas yanıt verisini maskeleyin veya engelleyin.' },
  permissions: ['hooks:ai.beforeRequest', 'hooks:ai.afterResponse'], entries: { server: './src/server.ts' },
})
