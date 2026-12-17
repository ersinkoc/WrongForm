import { defineBuilder } from '@wrongform/plugin-sdk/client'
import { registerFields } from './contributions.js'

export default defineBuilder(ctx => {
  registerFields(ctx.fields)
  ctx.palette.add({ type: 'locale-de/steuer-id', group: 'locale', keywords: ['steuer-id', 'idnr', 'German tax ID'] })
  ctx.palette.add({ type: 'locale-de/ust-idnr', group: 'locale', keywords: ['ust', 'umsatzsteuer', 'German VAT'] })
  ctx.palette.add({ type: 'locale-de/plz', group: 'locale', keywords: ['plz', 'postleitzahl', 'German postal code'] })
})
