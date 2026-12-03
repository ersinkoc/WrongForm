import { defineRuntime } from '@wrongform/plugin-sdk/client'
import { registerEnglishLocales } from './locales.js'

export default defineRuntime(ctx => {
  registerEnglishLocales(ctx.locales)
})
