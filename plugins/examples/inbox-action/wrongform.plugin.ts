import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'example-inbox-action',
  version: '0.1.0',
  engine: '>=0.9.0 <2.0.0',
  trust: 'platform',
  author: 'WrongForm',
  license: 'MIT',
  displayName: { en: 'Review batch example', tr: 'İnceleme grubu örneği' },
  description: {
    en: 'Check the number of selected inbox responses against a review limit.',
    tr: 'Gelen kutusunda seçilen yanıt sayısını inceleme sınırıyla karşılaştırır.',
  },
  contributes: ['inboxActions'],
  entries: { server: './src/server.ts' },
})
