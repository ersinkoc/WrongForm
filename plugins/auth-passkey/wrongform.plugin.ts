import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'auth-passkey', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Passkeys', tr: 'Geçiş anahtarları' },
  description: { en: 'WebAuthn verification for management accounts.', tr: 'Yönetim hesapları için WebAuthn doğrulaması.' },
  contributes: ['authProviders'], permissions: ['identity:passkeys'], entries: { server: './src/server.ts' },
})
