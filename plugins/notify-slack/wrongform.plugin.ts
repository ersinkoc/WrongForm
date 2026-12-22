import { v } from '@oxog/vld'
import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'notify-slack', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Slack notifications', tr: 'Slack bildirimleri' },
  description: { en: 'Deliver record notifications through a Slack incoming webhook.', tr: 'Kayıt bildirimlerini Slack webhook adresine gönderir.' },
  contributes: ['notifyChannels'], permissions: ['network:hooks.slack.com', 'secrets'],
  configScope: 'tenant',
  config: v.strictObject({
    submissionNotices: v.boolean().meta({ title: 'New response notices' }).default(false),
    taskNotices: v.boolean().meta({ title: 'Task assignment notices' }).default(false),
  }),
  secrets: [{ name: 'webhook-url', scope: 'tenant', label: { en: 'Slack incoming webhook URL', tr: 'Slack webhook adresi' } }],
  entries: { server: './src/server.ts' },
})
