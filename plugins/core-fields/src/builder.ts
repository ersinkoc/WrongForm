import { defineBuilder } from '@wrongform/plugin-sdk/client'
import { registerCoreFields } from './register.js'

export default defineBuilder(ctx => {
  registerCoreFields(ctx)
  ctx.palette.add({ type: 'core-fields/text', group: 'basic', keywords: ['name', 'metin', 'isim'] })
  ctx.palette.add({ type: 'core-fields/textarea', group: 'basic', keywords: ['notes', 'description', 'not', 'açıklama'] })
  ctx.palette.add({ type: 'core-fields/number', group: 'basic', keywords: ['number', 'quantity', 'sayı', 'miktar'] })
})
