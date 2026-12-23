import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'core-fields',
  version: '0.34.0',
  engine: '>=0.9.0 <2.0.0',
  displayName: { en: 'Form fields', tr: 'Form alanları' },
  description: { en: 'Standard field types for WrongForm.', tr: 'WrongForm için standart alan tipleri.' },
  author: 'WrongForm',
  license: 'MIT',
  trust: 'core',
  contributes: ['fields'],
  entries: { server: './src/server.ts', runtime: './src/runtime.tsx', builder: './src/builder.ts' },
})
