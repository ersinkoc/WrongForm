import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'core-lints',
  version: '0.1.0',
  engine: '>=0.9.0 <2.0.0',
  displayName: { en: 'Form suggestions', tr: 'Form önerileri' },
  description: { en: 'Form structure and accessibility suggestions in the editor.', tr: 'Editörde form yapısı ve erişilebilirlik önerileri.' },
  author: 'WrongForm',
  license: 'MIT',
  trust: 'core',
  contributes: ['builderLints'],
  entries: { builder: './src/builder.ts' },
})
