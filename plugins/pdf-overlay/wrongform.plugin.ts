import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'pdf-overlay', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'PDF Overlay', tr: 'Mevcut PDF Şablonları' },
  description: { en: 'Fill source PDF fields and position form data on existing pages.',
    tr: 'Mevcut PDF alanlarını doldurur ve form verilerini sayfaya yerleştirir.' },
  contributes: ['pdfOverlays'], permissions: [], entries: { server: './src/server.ts', builder: './src/builder/index.ts' },
})
