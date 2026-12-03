import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'locale-tr',
  version: '0.1.0',
  engine: '^0.0.0',
  displayName: { en: 'Türkiye', tr: 'Türkiye' },
  description: { en: 'Turkish identity, tax and bank account number formats.', tr: 'Türkiye kimlik, vergi ve banka hesap numarası biçimleri.' },
  author: 'WrongForm',
  license: 'MIT',
  trust: 'core',
  contributes: ['fields', 'validators', 'functions'],
  entries: { server: './src/server.ts', runtime: './src/runtime.tsx', builder: './src/builder.ts' },
})
