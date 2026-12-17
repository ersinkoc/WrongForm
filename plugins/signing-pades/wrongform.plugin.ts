import { definePlugin } from '@wrongform/plugin-sdk'
import { localSigningConfig } from './src/config.js'

export default definePlugin({
  id: 'signing-pades', version: '0.1.0', engine: '^0.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Local PDF Signing', tr: 'Yerel PDF İmzalama' },
  description: { en: 'Sign generated PDFs using the organization’s PKCS#12 certificate.',
    tr: 'Oluşturulan PDF belgelerini kuruluşun PKCS#12 sertifikasıyla imzalayın.' },
  contributes: ['signingProviders'], permissions: ['secrets'],
  configScope: 'tenant', config: localSigningConfig,
  secrets: [{ name: 'identity', scope: 'tenant', label: { en: 'PKCS#12 identity (JSON)', tr: 'PKCS#12 imza kimliği (JSON)' } }],
  entries: { server: './src/server.ts' },
})
