import { degrees } from 'pdf-lib'
import type { Color, PDFFont } from 'pdf-lib'
import { overlayPoint } from './canvas.js'
import type { OverlayCanvasPage } from './canvas.js'
import type { OverlayPlacement } from './model.js'

export interface BoxedTextOptions {
  readonly rect: OverlayPlacement['rect']
  readonly align: OverlayPlacement['align']
  readonly pitchPt: number
  readonly sizePt: number
}

export function boxedGlyphs(text: string, font: PDFFont, { rect, pitchPt, sizePt, align }: BoxedTextOptions) {
  if (!Number.isFinite(pitchPt) || pitchPt <= 0) throw new RangeError('PDF character boxes require a positive pitch')
  const slots = Math.floor((rect.widthPt + 0.000_001) / pitchPt)
  const characters = Array.from(text).slice(0, slots)
  if (!characters.length) return []
  const widest = characters.reduce((max, character) => Math.max(max, font.widthOfTextAtSize(character, 1)), 0)
  const height = font.heightAtSize(1, { descender: false })
  const size = Math.min(sizePt, pitchPt / widest, rect.heightPt / height)
  const unused = slots - characters.length
  const offset = align === 'right' ? unused : align === 'center' ? Math.floor(unused / 2) : 0
  const y = rect.yPt + (rect.heightPt - height * size) / 2
  return characters.map((character, index) => {
    const center = rect.xPt + (offset + index + 0.5) * pitchPt
    return { character, x: center - font.widthOfTextAtSize(character, size) / 2, y, size }
  })
}

export function drawBoxedText({ page, geometry }: OverlayCanvasPage, text: string, font: PDFFont, color: Color, options: BoxedTextOptions) {
  for (const { character, x, y, size } of boxedGlyphs(text, font, options)) {
    const position = overlayPoint(geometry, x, y)
    page.drawText(character, { ...position, font, size: size / geometry.unit, color, rotate: degrees(geometry.rotation) })
  }
}
