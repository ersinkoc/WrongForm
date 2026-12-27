import { v } from '@oxog/vld'
import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'notify-teams', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Microsoft Teams notifications', tr: 'Microsoft Teams bildirimleri' },
  description: {
    en: 'Deliver record notifications to Microsoft Teams through a Teams Workflows trigger.',
    tr: 'Kayıt bildirimlerini Teams Workflows tetikleyicisiyle Microsoft Teams’e gönderir.',
  },
  contributes: ['notifyChannels'], permissions: ['network:*.api.powerplatform.com', 'secrets'],
  configScope: 'tenant',
  config: v.strictObject({
    submissionNotices: v.boolean().meta({ title: 'New response notices',
      'x-wrongform-label': { en: 'New response notices', tr: 'Yeni yanıt bildirimleri' } }).default(false),
    taskNotices: v.boolean().meta({ title: 'Task assignment notices',
      'x-wrongform-label': { en: 'Task assignment notices', tr: 'Görev atama bildirimleri' } }).default(false),
  }),
  secrets: [{ name: 'webhook-url', scope: 'tenant', label: { en: 'Teams Workflows webhook URL', tr: 'Teams Workflows webhook adresi' } }],
  entries: { server: './src/server.ts' },
})
