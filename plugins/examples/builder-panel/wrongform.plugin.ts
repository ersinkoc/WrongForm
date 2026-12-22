import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'example-builder-panel',
  version: '0.1.0',
  engine: '>=0.9.0 <2.0.0',
  trust: 'platform',
  author: 'WrongForm',
  license: 'MIT',
  displayName: { en: 'Form overview example', tr: 'Form özeti örneği' },
  description: { en: 'Show the active page and selection in the form editor.', tr: 'Form editöründe etkin sayfayı ve seçimi gösterir.' },
  contributes: ['builderPanels'],
  entries: { builder: './src/builder.tsx' },
})
