import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'locale-en',
  version: '0.1.0',
  engine: '^0.0.0',
  displayName: { en: 'Country formats', tr: 'Ülke biçimleri' },
  description: { en: 'Default phone numbering plans.', tr: 'Varsayılan telefon numarası biçimleri.' },
  author: 'WrongForm',
  license: 'MIT',
  trust: 'core',
  contributes: ['locales'],
  entries: { server: './src/server.ts', runtime: './src/runtime.ts' },
})
