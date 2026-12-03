import { defineServer } from '@wrongform/plugin-sdk'
import { registerEnglishLocales } from './locales.js'
import { usStates } from './us-states.js'

export default defineServer(ctx => {
  registerEnglishLocales(ctx.locales)
  ctx.dataSources.register(usStates)
})
