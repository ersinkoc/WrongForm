import { defineBuilder } from '@wrongform/plugin-sdk/client'
import { OverlayAcroFormEditor } from './acroform-editor.js'
import { OverlayPlacementInspector } from './placement-inspector.js'
import { OverlayCanvas } from './placement-canvas.js'
import { deserializeOverlayTemplate, serializeOverlayTemplate } from './template-serializer.js'

export default defineBuilder(ctx => {
  ctx.pdfOverlays.registerCanvas(OverlayCanvas)
  ctx.pdfOverlays.registerPlacementInspector(OverlayPlacementInspector)
  ctx.pdfOverlays.registerAcroFormEditor(OverlayAcroFormEditor)
  ctx.pdfOverlays.registerTemplateSerializer(serializeOverlayTemplate, deserializeOverlayTemplate)
})
