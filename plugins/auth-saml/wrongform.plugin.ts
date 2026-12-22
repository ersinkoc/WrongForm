import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'auth-saml', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'SAML single sign-on', tr: 'SAML ile tek oturum açma' },
  description: { en: 'Verify signed SAML identities for an organization.', tr: 'Kuruluşun imzalı SAML kimliğini doğrular.' },
  contributes: ['authProviders'], permissions: ['identity:saml'], entries: { server: './src/server.ts' },
})
