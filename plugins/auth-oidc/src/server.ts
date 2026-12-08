import { defineServer } from '@wrongform/plugin-sdk'
import { oidcProvider } from './protocol.js'

export default defineServer(ctx => {
  ctx.authProviders.register({ name: 'oidc', kind: 'primary', oidc: oidcProvider })
})
