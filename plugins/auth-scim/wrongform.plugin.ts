import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'auth-scim', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'SCIM directory provisioning', tr: 'SCIM dizin eşitleme' },
  description: { en: 'Connect an organization directory with an isolated service credential.', tr: 'Kuruluş dizinini ayrı hizmet anahtarıyla bağlar.' },
  contributes: ['authProviders'], permissions: ['identity:scim'], entries: { server: './src/server.ts' },
})
