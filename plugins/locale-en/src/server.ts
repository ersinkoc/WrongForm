import { defineServer } from '@wrongform/plugin-sdk'
import { registerAddresses } from './addresses.js'
import { registerPhones } from './phones.js'

export default defineServer(ctx => {
  registerPhones(ctx.locales)
  registerAddresses(ctx.locales)
})
