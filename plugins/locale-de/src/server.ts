import { defineServer } from '@wrongform/plugin-sdk'
import { registerFields } from './contributions.js'
import { gdprConsent, gdprNotice } from './gdpr-blocks.js'
import { registerGermanLocales } from './locales.js'

export default defineServer(ctx => {
  registerFields(ctx.fields)
  registerGermanLocales(ctx.locales)
  ctx.blocks.register(gdprNotice)
  ctx.blocks.register(gdprConsent)
})
