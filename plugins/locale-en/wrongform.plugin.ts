import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'locale-en',
  version: '0.2.0',
  engine: '>=0.9.0 <2.0.0',
  displayName: { en: 'Country formats', tr: 'Ülke biçimleri' },
  description: { en: 'Default phone and address formats.', tr: 'Varsayılan telefon ve adres biçimleri.' },
  author: 'WrongForm',
  license: 'MIT',
  trust: 'core',
  contributes: ['locales', 'dataSources'],
  entries: { server: './src/server.ts', runtime: './src/runtime.ts' },
})
