import { defineServer } from '@wrongform/plugin-sdk'
import { registerIsikukood } from './contributions.js'
import { gdprConsent, gdprNotice } from './gdpr-blocks.js'
import { registerEstonianLocales } from './locales.js'

export default defineServer(ctx => {
  registerIsikukood(ctx)
  registerEstonianLocales(ctx.locales)
  ctx.blocks.register(gdprNotice)
  ctx.blocks.register(gdprConsent)
})
