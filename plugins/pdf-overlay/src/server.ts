import { defineServer } from '@wrongform/plugin-sdk'
import { listOverlayFields, suggestOverlayField } from './acroform.js'
import { renderOverlayPdf } from './fill.js'
import { overlayTemplateSchema } from './model.js'
import type { OverlayBinding, OverlayTemplate } from './model.js'
import { prepareOverlayPreviewPage } from './preview.js'
import { openOverlayPdf } from './source.js'
import { validateOverlaySource } from './source-validation.js'

const verification = (binding: OverlayBinding) => binding.kind === 'qr' && binding.content === 'verify'

export default defineServer(ctx => {
  ctx.pdfOverlays.register<OverlayTemplate>({
    name: 'overlay', definitionSchema: overlayTemplateSchema,
    async inspect(bytes, candidates, signal) {
      signal.throwIfAborted()
      const { document, pages } = await openOverlayPdf(bytes)
      signal.throwIfAborted()
      return {
        pages: pages.map(({ index, widthPt, heightPt }) => ({ index, widthPt, heightPt })),
        fields: listOverlayFields(document).map(field => {
          const suggestedKey = suggestOverlayField(field, candidates)
          return suggestedKey ? { ...field, suggestedKey } : field
        }),
      }
    },
    preview: prepareOverlayPreviewPage,
    plan(definition) {
      return {
        baseFileId: definition.baseFileId, fontFamily: definition.font.family,
        verification: definition.placements.some(placement => verification(placement.binding))
          || Object.values(definition.acroForm?.mapping ?? {}).some(verification),
      }
    },
    validateSource: validateOverlaySource,
    render(definition, source) { return renderOverlayPdf({ ...source, definition }) },
  })
})
