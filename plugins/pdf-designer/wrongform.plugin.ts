import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'pdf-designer', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'PDF Designer', tr: 'PDF Tasarımcısı' },
  description: { en: 'Render versioned block templates as printable documents.',
    tr: 'Sürüm kaydı bulunan blok şablonlarını baskıya hazır belgelere dönüştürür.' },
  contributes: ['pdfLayouts'], permissions: [], entries: { server: './src/server.ts', builder: './src/builder/index.ts' },
})
