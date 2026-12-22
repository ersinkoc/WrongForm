import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'auth-oidc', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'OpenID Connect', tr: 'OpenID Connect' },
  description: { en: 'Verify the identity returned by an organization’s OIDC provider.', tr: 'Kuruluşun OIDC sağlayıcısından gelen kimliği doğrular.' },
  contributes: ['authProviders'], permissions: ['identity:oidc'], entries: { server: './src/server.ts' },
})
