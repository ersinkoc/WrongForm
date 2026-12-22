import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'kms-local', version: '0.1.1', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Local key management', tr: 'Yerel anahtar yönetimi' },
  description: { en: 'Wraps response data keys with a locally derived key.', tr: 'Yanıt veri anahtarlarını yerelde türetilen anahtarla sarar.' },
  contributes: ['kmsProviders'], permissions: [], entries: { server: './src/server.ts' },
})
