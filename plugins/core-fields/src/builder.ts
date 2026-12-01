import { defineBuilder } from '@wrongform/plugin-sdk/client'
import { registerTextFields } from './register.js'

export default defineBuilder(ctx => {
  registerTextFields(ctx)
  ctx.palette.add({ type: 'core-fields/text', group: 'basic', keywords: ['name', 'metin', 'isim'] })
  ctx.palette.add({ type: 'core-fields/textarea', group: 'basic', keywords: ['notes', 'description', 'not', 'açıklama'] })
})
