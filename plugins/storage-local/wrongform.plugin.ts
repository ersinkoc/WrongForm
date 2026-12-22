import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'storage-local', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Local file storage', tr: 'Yerel dosya depolaması' },
  description: { en: 'Private streaming storage on the installation filesystem.', tr: 'Kurulum dosya sisteminde özel akış depolaması.' },
  contributes: ['storage'], permissions: [], entries: { server: './src/server.ts' },
})
