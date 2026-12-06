import { defineBuilder } from '@wrongform/plugin-sdk/client'
import { PdfLayoutEditor } from './layout-editor.js'
import { startPdfLayout } from './starter.js'

export default defineBuilder(ctx => {
  ctx.pdfLayouts.registerEditor({ name: 'designed', create: startPdfLayout, component: PdfLayoutEditor })
})
