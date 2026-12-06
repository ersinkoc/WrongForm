import { fillOverlayForm } from './acroform-fill.js'
import { overlayBindingResolver } from './bindings.js'
import type { OverlayBindingInput } from './bindings.js'
import { createOverlayCanvas } from './canvas.js'
import { embedOverlayFont, measureOverlayGlyphs } from './fonts.js'
import type { OverlayFontSources } from './fonts.js'
import { overlayTemplateSchema } from './model.js'
import type { OverlayTemplate } from './model.js'
import { createOverlayPainter } from './paint.js'
import type { OverlayPaintInput } from './paint.js'
import { openOverlayPdf } from './source.js'

export interface OverlayRenderInput extends OverlayBindingInput, Pick<OverlayPaintInput, 'encodeQr' | 'readImage' | 'signal'> {
  readonly definition: unknown
  readonly source: Uint8Array
  readonly fonts: OverlayFontSources
}

export class OverlayDefinitionError extends Error {
  constructor(readonly code: 'definition' | 'source_geometry') {
    super(code === 'definition' ? 'The PDF overlay definition is invalid' : 'The PDF overlay source pages do not match the definition')
    this.name = 'OverlayDefinitionError'
  }
}

export async function renderOverlayPdf({ definition, source: bytes, fonts, signal, readImage, encodeQr, ...scope }: OverlayRenderInput) {
  signal.throwIfAborted()
  const parsed = overlayTemplateSchema.safeParse(definition)
  if (!parsed.success) throw new OverlayDefinitionError('definition')
  const template: OverlayTemplate = parsed.data
  const source = await openOverlayPdf(bytes)
  signal.throwIfAborted()
  if (source.pages.length !== template.pages.length || source.pages.some((page, index) => {
    const expected = template.pages[index]
    return expected?.widthPt !== page.widthPt || expected.heightPt !== page.heightPt
  })) throw new OverlayDefinitionError('source_geometry')

  const resolve = overlayBindingResolver(scope)
  const { family, sizePt, color } = template.font
  if (template.acroForm || source.document.catalog.getAcroForm()) {
    const font = await embedOverlayFont(source.document, family, fonts)
    signal.throwIfAborted()
    fillOverlayForm(source.document, template.acroForm?.mapping ?? {}, resolve, font)
  }

  const { document, pages } = await createOverlayCanvas(source)
  const font = await embedOverlayFont(document, family, fonts)
  const measureGlyph = template.placements.some(placement => placement.charSpacingPt) ? measureOverlayGlyphs(family, fonts) : undefined
  const paint = pages.map(page => createOverlayPainter(page, { document, font, baseSizePt: sizePt, color, readImage, encodeQr, signal, measureGlyph }))
  for (const placement of template.placements) {
    signal.throwIfAborted()
    const binding = resolve(placement.binding)
    const draw = paint[placement.page]
    if (binding && draw) await draw(placement, binding)
  }
  signal.throwIfAborted()
  const output = await document.save()
  signal.throwIfAborted()
  return output
}
