import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'example-dashboard-widget', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'platform', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Dashboard note example', tr: 'Pano notu örneği' },
  description: { en: 'Share a team note on a dashboard and in its report.', tr: 'Panoda ve raporunda ekip notu paylaşır.' },
  contributes: ['dashboardWidgets'],
  entries: { server: './src/server.ts', builder: './src/builder.tsx' },
})
