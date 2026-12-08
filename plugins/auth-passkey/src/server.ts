import { defineServer } from '@wrongform/plugin-sdk'
import { passkeyProvider } from './verify.js'

export default defineServer(ctx => {
  ctx.authProviders.register({ name: 'passkey', kind: 'primary', passkey: passkeyProvider })
})
