import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'core-validators',
  version: '0.2.0',
  engine: '^0.0.0',
  displayName: { en: 'Form validation', tr: 'Form doğrulama' },
  description: { en: 'Standard text, number and pattern validation rules.', tr: 'Standart metin, sayı ve desen doğrulama kuralları.' },
  author: 'WrongForm',
  license: 'MIT',
  trust: 'core',
  contributes: ['validators'],
  entries: { server: './src/server.ts', runtime: './src/runtime.ts' },
})
