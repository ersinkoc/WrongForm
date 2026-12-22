import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'auth-password', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Password sign-in', tr: 'Şifreyle giriş' },
  description: { en: 'Primary sign-in using a WrongForm account password.', tr: 'WrongForm hesap şifresiyle birincil giriş.' },
  contributes: ['authProviders'],
  permissions: ['identity:passwords'],
  entries: { server: './src/server.ts' },
})
