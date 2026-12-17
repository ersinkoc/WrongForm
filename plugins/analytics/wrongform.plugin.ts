import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'analytics', version: '0.1.0', engine: '^0.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Form analytics', tr: 'Form analitiği' },
  description: { en: 'Measures published form interactions without collecting answers.', tr: 'Yayımlanmış form etkileşimlerini yanıtları toplamadan ölçer.' },
  contributes: ['dashboardWidgets'],
  entries: { server: './src/ingest.ts' },
})
