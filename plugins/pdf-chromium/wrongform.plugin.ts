import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'pdf-chromium', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Chromium PDF', tr: 'Chromium PDF' },
  description: { en: 'Render and rasterize documents with the installation’s private PDF service.',
    tr: 'Belge PDF ve önizlemelerini kurulumun özel PDF hizmetinde üretir.' },
  contributes: ['pdfRenderers'], permissions: [], entries: { server: './src/server.ts' },
})
