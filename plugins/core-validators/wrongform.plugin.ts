import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'core-validators',
  version: '0.5.0',
  engine: '>=0.9.0 <2.0.0',
  displayName: { en: 'Form validation', tr: 'Form doğrulama' },
  description: { en: 'Standard text, number, date, and attachment validation rules.', tr: 'Standart metin, sayı, tarih ve dosya doğrulama kuralları.' },
  author: 'WrongForm',
  license: 'MIT',
  trust: 'core',
  contributes: ['validators'],
  entries: { server: './src/server.ts', runtime: './src/runtime.ts' },
})
