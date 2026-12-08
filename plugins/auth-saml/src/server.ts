import { defineServer } from '@wrongform/plugin-sdk'
import { samlProvider } from './protocol.js'

export default defineServer(ctx => {
  ctx.authProviders.register({ name: 'saml', kind: 'primary', saml: samlProvider })
})
