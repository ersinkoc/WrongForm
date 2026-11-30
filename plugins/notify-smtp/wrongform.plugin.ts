import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'notify-smtp', version: '0.1.0', engine: '^0.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'SMTP email', tr: 'SMTP e-postası' },
  description: { en: 'Send platform notifications by email.', tr: 'Platform bildirimlerini e-postayla gönderir.' },
  contributes: ['notifyChannels'], permissions: [],
  entries: { server: './src/server.ts' },
})
