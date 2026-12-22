import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'locale-tr',
  version: '0.1.0',
  engine: '>=0.9.0 <2.0.0',
  displayName: { en: 'Türkiye', tr: 'Türkiye' },
  description: { en: 'Turkish identifiers, addresses and phone number formats.', tr: 'Türkiye kimlik, adres ve telefon numarası biçimleri.' },
  author: 'WrongForm',
  license: 'MIT',
  trust: 'core',
  functionsNamespace: 'tr',
  contributes: ['fields', 'validators', 'functions', 'dataSources', 'locales', 'blocks'],
  entries: { server: './src/server.ts', runtime: './src/runtime.tsx', builder: './src/builder.ts' },
})
