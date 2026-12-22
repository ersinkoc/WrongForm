import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'audit', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Audit', tr: 'Denetim' },
  description: { en: 'Records core events in the audit history.', tr: 'Çekirdek olaylarını denetim geçmişine kaydeder.' },
  permissions: ['audit:capture'],
  entries: { server: './src/server.ts' },
})
