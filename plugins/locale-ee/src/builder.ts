import { defineBuilder } from '@wrongform/plugin-sdk/client'
import { isikukoodField } from './contributions.js'

export default defineBuilder(ctx => {
  ctx.fields.register(isikukoodField)
  ctx.palette.add({ type: 'locale-ee/isikukood', group: 'locale', keywords: ['isikukood', 'Estonia', 'Eesti', 'personal code'] })
})
