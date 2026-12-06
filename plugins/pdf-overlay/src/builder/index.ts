import { defineBuilder } from '@wrongform/plugin-sdk/client'
import { OverlayPlacementInspector } from './placement-inspector.js'
import { OverlayCanvas } from './placement-canvas.js'

export default defineBuilder(ctx => {
  ctx.pdfOverlays.registerCanvas(OverlayCanvas)
  ctx.pdfOverlays.registerPlacementInspector(OverlayPlacementInspector)
})
