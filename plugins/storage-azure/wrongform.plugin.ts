import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'storage-azure', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Azure Blob storage', tr: 'Azure Blob depolaması' },
  description: { en: 'Private streaming storage with an Azure Blob container.', tr: 'Azure Blob özel container ile akışlı dosya depolaması.' },
  contributes: ['storage'], permissions: [], entries: { server: './src/server.ts' },
})
