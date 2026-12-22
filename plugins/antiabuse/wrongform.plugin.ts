import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'antiabuse', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Form abuse protection', tr: 'Form kötüye kullanım koruması' },
  description: { en: 'Single-use proof of work for protected forms.', tr: 'Korumalı formlar için tek kullanımlık proof-of-work.' },
  permissions: ['storage:own'], entries: { server: './src/server.ts' },
})
