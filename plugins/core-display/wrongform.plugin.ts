import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'core-display',
  version: '0.3.0',
  engine: '>=0.9.0 <2.0.0',
  displayName: { en: 'Form content', tr: 'Form içeriği' },
  description: { en: 'Content for the layout of a form.', tr: 'Form yerleşimi için içerik öğeleri.' },
  author: 'WrongForm',
  license: 'MIT',
  trust: 'core',
  contributes: ['fields'],
  entries: { server: './src/server.ts', runtime: './src/runtime.tsx' },
})
