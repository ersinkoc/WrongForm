import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'storage-s3', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'S3 storage', tr: 'S3 depolaması' },
  description: { en: 'Private streaming storage with an S3-compatible bucket.', tr: 'S3 uyumlu özel bucket ile akışlı dosya depolaması.' },
  contributes: ['storage'], permissions: [], entries: { server: './src/server.ts' },
})
