import { defineBuilder } from '@wrongform/plugin-sdk/client'
import { OverlayCanvas } from './placement-canvas.js'

export default defineBuilder(ctx => {
  ctx.pdfOverlays.registerCanvas(OverlayCanvas)
})
