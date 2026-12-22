import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'core-functions',
  version: '0.1.0',
  engine: '>=0.9.0 <2.0.0',
  displayName: { en: 'Standard functions', tr: 'Standart fonksiyonlar' },
  description: { en: 'Standard WFX functions for form expressions.', tr: 'Form ifadeleri için standart WFX fonksiyonları.' },
  author: 'WrongForm',
  license: 'MIT',
  trust: 'core',
  contributes: ['functions'],
  entries: { server: './src/server.ts', runtime: './src/runtime.ts' },
})
