import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'exports-core',
  version: '0.2.0',
  engine: '>=0.9.0 <2.0.0',
  displayName: { en: 'Table exports', tr: 'Tablo dışa aktarma' },
  description: { en: 'Stream form responses into portable files.', tr: 'Form yanıtlarını taşınabilir dosyalara aktarır.' },
  author: 'WrongForm',
  license: 'MIT',
  trust: 'core',
  contributes: ['exports'],
  entries: { server: './src/server.ts' },
})
