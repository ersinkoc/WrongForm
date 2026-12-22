import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'example-admin-page',
  version: '0.1.0',
  engine: '>=0.9.0 <2.0.0',
  trust: 'platform',
  author: 'WrongForm',
  license: 'MIT',
  displayName: { en: 'Form checklist example', tr: 'Form kontrol listesi örneği' },
  description: { en: 'Show a launch checklist in organization settings.', tr: 'Kuruluş ayarlarında yayın kontrol listesi gösterir.' },
  contributes: ['adminPages'],
  entries: { server: './src/server.ts', builder: './src/builder.tsx' },
})
