import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'notify-sms-netgsm', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Netgsm SMS', tr: 'Netgsm SMS' },
  description: { en: 'Send verification codes and notifications by SMS.', tr: 'Doğrulama kodlarını ve bildirimleri SMS ile gönderir.' },
  contributes: ['notifyChannels'], permissions: ['network:ext-api.netgsm.com.tr'],
  entries: { server: './src/server.ts' },
})
