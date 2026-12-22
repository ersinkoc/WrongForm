import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'auth-magic-link', version: '0.1.2', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Sign-in link', tr: 'Giriş bağlantısı' },
  description: { en: 'Single-use account sign-in by email.', tr: 'E-posta ile tek kullanımlık hesap girişi.' },
  contributes: ['authProviders', 'jobs'], permissions: ['identity:magic-links', 'jobs', 'notify:send'],
  entries: { server: './src/server.ts' },
})
