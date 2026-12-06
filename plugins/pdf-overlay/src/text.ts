import { clip, closePath, degrees, endPath, lineTo, moveTo, popGraphicsState, pushGraphicsState } from 'pdf-lib'
import type { Color, PDFFont } from 'pdf-lib'
import { overlayPoint } from './canvas.js'
import type { OverlayCanvasPage } from './canvas.js'

export interface OverlayTextOptions {
  readonly rect: { readonly xPt: number; readonly yPt: number; readonly widthPt: number; readonly heightPt: number }
  readonly align: 'left' | 'center' | 'right'
  readonly fit: 'shrink' | 'wrap' | 'clip'
  readonly sizePt: number
}

function wrapLine(text: string, fits: (value: string) => boolean): string[] {
  if (!text.trim()) return ['']
  const lines: string[] = []
  let line = ''
  for (const word of text.trim().split(/\s+/u)) {
    const joined = line ? `${line} ${word}` : word
    if (fits(joined)) { line = joined; continue }
    if (line) lines.push(line)
    line = ''
    if (fits(word)) { line = word; continue }
    for (const character of word) {
      if (line && !fits(line + character)) { lines.push(line); line = '' }
      line += character
    }
  }
  return [...lines, line]
}

export function layoutOverlayText(text: string, font: PDFFont, { rect, align, fit, sizePt }: OverlayTextOptions) {
  if (!text) return []
  const paragraphs = text.replace(/\r\n?/gu, '\n').split('\n')
  const ascent = font.heightAtSize(1, { descender: false })
  const bodyHeight = font.heightAtSize(1)
  const step = bodyHeight * 1.2
  const lines = fit === 'wrap' ? paragraphs.flatMap(line => wrapLine(line, value => font.widthOfTextAtSize(value, sizePt) <= rect.widthPt)) : paragraphs
  const widest = fit === 'shrink' ? lines.reduce((width, line) => Math.max(width, font.widthOfTextAtSize(line, 1)), 0) : 0
  const fullHeight = bodyHeight + (lines.length - 1) * step
  const size = fit === 'shrink' ? Math.min(sizePt, rect.widthPt / widest, rect.heightPt / fullHeight) : sizePt
  if (!Number.isFinite(size) || size <= 0) return []
  const aligned = align === 'center' ? 0.5 : align === 'right' ? 1 : 0
  return lines.flatMap((line, index) => {
    const yPt = rect.yPt + rect.heightPt - (ascent + index * step) * size
    if (!line || yPt + ascent * size <= rect.yPt || (fit === 'wrap' && yPt - (bodyHeight - ascent) * size < rect.yPt)) return []
    const free = rect.widthPt - font.widthOfTextAtSize(line, size)
    return [{ text: line, xPt: rect.xPt + aligned * free, yPt, sizePt: size }]
  })
}

export function drawOverlayText({ page, geometry }: OverlayCanvasPage, text: string, font: PDFFont, color: Color, options: OverlayTextOptions) {
  const lines = layoutOverlayText(text, font, options)
  if (!lines.length) return
  const { xPt, yPt, widthPt, heightPt } = options.rect
  const start = overlayPoint(geometry, xPt, yPt)
  const right = overlayPoint(geometry, xPt + widthPt, yPt)
  const corner = overlayPoint(geometry, xPt + widthPt, yPt + heightPt)
  const top = overlayPoint(geometry, xPt, yPt + heightPt)
  page.pushOperators(pushGraphicsState(), moveTo(start.x, start.y), lineTo(right.x, right.y), lineTo(corner.x, corner.y),
    lineTo(top.x, top.y), closePath(), clip(), endPath())
  try {
    for (const line of lines) {
      page.drawText(line.text, { ...overlayPoint(geometry, line.xPt, line.yPt),
        font, size: line.sizePt / geometry.unit, color, rotate: degrees(geometry.rotation) })
    }
  } finally { page.pushOperators(popGraphicsState()) }
}
