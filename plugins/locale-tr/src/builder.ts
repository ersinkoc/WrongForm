import { defineBuilder } from '@wrongform/plugin-sdk/client'
import { registerIdentifierFields } from './contributions.js'

export default defineBuilder(ctx => {
  registerIdentifierFields(ctx.fields)
  ctx.palette.add({ type: 'locale-tr/tckn', group: 'locale', keywords: ['tckn', 'kimlik', 'identity', 'tc'] })
  ctx.palette.add({ type: 'locale-tr/vkn', group: 'locale', keywords: ['vkn', 'vergi', 'tax'] })
})
