import { definePlugin } from '@wrongform/plugin-sdk'
import { tenantSmtpConfig } from './src/config.js'

export default definePlugin({
  id: 'notify-smtp', version: '0.7.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'SMTP email', tr: 'SMTP e-postası' },
  description: { en: 'Send platform and form notifications by email.', tr: 'Platform ve form bildirimlerini e-postayla gönderir.' },
  contributes: ['notifyChannels'], permissions: [],
  configScope: 'tenant', config: tenantSmtpConfig,
  secrets: [{ name: 'smtp-password', scope: 'tenant', label: { en: 'SMTP password', tr: 'SMTP parolası' } }],
  entries: { server: './src/server.ts' },
})
