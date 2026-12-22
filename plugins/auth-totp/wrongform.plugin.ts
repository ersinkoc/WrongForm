import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'auth-totp', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Authenticator app', tr: 'Kimlik doğrulama uygulaması' },
  description: { en: 'TOTP and recovery codes for management accounts.', tr: 'Yönetim hesapları için TOTP ve kurtarma kodları.' },
  contributes: ['authProviders'], permissions: ['identity:totp'], entries: { server: './src/server.ts' },
})
