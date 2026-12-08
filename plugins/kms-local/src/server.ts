import { defineServer } from '@wrongform/plugin-sdk'
import { localKmsProvider } from './provider.js'

export default defineServer(ctx => {
  ctx.kmsProviders.register(localKmsProvider)
})
