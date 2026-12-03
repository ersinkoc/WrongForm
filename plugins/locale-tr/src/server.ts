import { defineServer } from '@wrongform/plugin-sdk'
import { districts, provinces } from './address-data.js'
import { registerIdentifiers } from './contributions.js'
import { kvkkConsentBlock, kvkkNoticeBlock } from './kvkk-blocks.js'
import { registerTurkishLocales } from './locales.js'

export default defineServer(ctx => {
  registerIdentifiers(ctx)
  registerTurkishLocales(ctx.locales)
  ctx.dataSources.register(provinces)
  ctx.dataSources.register(districts)
  ctx.blocks.register(kvkkNoticeBlock)
  ctx.blocks.register(kvkkConsentBlock)
})
