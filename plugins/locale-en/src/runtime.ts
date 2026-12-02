import { defineRuntime } from '@wrongform/plugin-sdk/client'
import { registerAddresses } from './addresses.js'
import { registerPhones } from './phones.js'

export default defineRuntime(ctx => {
  registerPhones(ctx.locales)
  registerAddresses(ctx.locales)
})
