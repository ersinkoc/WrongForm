import { definePlugin } from '@wrongform/plugin-sdk'
import { signingConfig } from './src/config.js'

export default definePlugin({
  id: 'signing-pades', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Local PDF Signing', tr: 'Yerel PDF İmzalama' },
  description: {
    en: 'Sign generated PDFs with the organization PKCS#12 certificate, optionally timestamped through an RFC 3161 authority.',
    tr: 'Oluşturulan PDF belgelerini kuruluşun PKCS#12 sertifikasıyla, isteğe bağlı RFC 3161 zaman damgasıyla imzalayın.',
  },
  contributes: ['signingProviders'], permissions: ['secrets'],
  configScope: 'both', config: signingConfig,
  secrets: [{ name: 'identity', scope: 'tenant', label: { en: 'PKCS#12 identity (JSON)', tr: 'PKCS#12 imza kimliği (JSON)' } }],
  entries: { server: './src/server.ts' },
})
