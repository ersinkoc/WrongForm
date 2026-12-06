import { degrees } from 'pdf-lib'
import type { Color, PDFFont } from 'pdf-lib'
import { overlayPoint } from './canvas.js'
import type { OverlayCanvasPage } from './canvas.js'
import type { OverlayPlacement } from './model.js'

export type MeasureOverlayGlyph = (character: string) => {
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
} | undefined

export interface BoxedTextOptions {
  readonly rect: OverlayPlacement['rect']
  readonly align: OverlayPlacement['align']
  readonly pitchPt: number
  readonly sizePt: number
  readonly measureGlyph?: MeasureOverlayGlyph | undefined
}

export function boxedGlyphs(text: string, font: PDFFont, { rect, pitchPt, sizePt, align, measureGlyph }: BoxedTextOptions) {
  if (!Number.isFinite(pitchPt) || pitchPt <= 0) throw new RangeError('PDF character boxes require a positive pitch')
  const slots = Math.floor((rect.widthPt + 0.000_001) / pitchPt)
  const characters = Array.from(text).slice(0, slots)
  if (!characters.length) return []
  const glyphs = characters.map(character => ({
    character,
    bounds: measureGlyph?.(character) ?? {
      minX: 0, minY: 0, maxX: font.widthOfTextAtSize(character, 1), maxY: font.heightAtSize(1, { descender: false }),
    },
  }))
  const width = glyphs.reduce((max, { bounds }) => Math.max(max, bounds.maxX - bounds.minX), 0)
  const height = glyphs.reduce((max, { bounds }) => Math.max(max, bounds.maxY - bounds.minY), 0)
  const size = Math.min(sizePt, pitchPt / width, rect.heightPt / height)
  const unused = slots - characters.length
  const offset = align === 'right' ? unused : align === 'center' ? Math.floor(unused / 2) : 0
  return glyphs.map(({ character, bounds: glyph }, index) => {
    const center = rect.xPt + (offset + index + 0.5) * pitchPt
    const x = center - (glyph.minX + glyph.maxX) * size / 2
    const y = rect.yPt + rect.heightPt / 2 - (glyph.minY + glyph.maxY) * size / 2
    return { character, x, y, size }
  })
}

export function drawBoxedText({ page, geometry }: OverlayCanvasPage, text: string, font: PDFFont, color: Color, options: BoxedTextOptions) {
  for (const { character, x, y, size } of boxedGlyphs(text, font, options)) {
    const position = overlayPoint(geometry, x, y)
    page.drawText(character, { ...position, font, size: size / geometry.unit, color, rotate: degrees(geometry.rotation) })
  }
}
