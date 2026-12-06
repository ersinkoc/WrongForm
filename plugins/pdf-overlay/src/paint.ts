import { degrees, grayscale, rgb } from 'pdf-lib'
import type { Color, PDFDocument, PDFFont } from 'pdf-lib'
import type { PdfLayoutRenderSource } from '@wrongform/plugin-sdk'
import type { ResolvedOverlayBinding } from './bindings.js'
import { drawBoxedText } from './box-text.js'
import type { MeasureOverlayGlyph } from './box-text.js'
import { ensureOverlayGlyphs } from './fonts.js'
import { overlayPoint } from './canvas.js'
import type { OverlayCanvasPage } from './canvas.js'
import type { OverlayPlacement } from './model.js'
import { drawOverlayText } from './text.js'

interface OverlayImageBytes {
  readonly bytes: Uint8Array
  readonly mime: 'image/png' | 'image/jpeg'
}

export interface OverlayPaintInput {
  readonly document: PDFDocument
  readonly font: PDFFont
  readonly color: string
  readonly baseSizePt: number
  readonly measureGlyph?: MeasureOverlayGlyph | undefined
  readonly signal: AbortSignal
  readonly readImage: (key: string) => OverlayImageBytes | undefined | Promise<OverlayImageBytes | undefined>
  readonly encodeQr: PdfLayoutRenderSource['encodeQr']
}

type Rect = OverlayPlacement['rect']
const horizontalOffset = { left: 0, center: 0.5, right: 1 } as const
const black = grayscale(0)
const white = grayscale(1)

function rectangle({ page, geometry }: OverlayCanvasPage, rect: Rect, color: Color) {
  page.drawRectangle({ ...overlayPoint(geometry, rect.xPt, rect.yPt),
    width: rect.widthPt / geometry.unit, height: rect.heightPt / geometry.unit, rotate: degrees(geometry.rotation), color })
}

function stampMark(canvas: OverlayCanvasPage, rect: Rect, mark: 'x' | 'check' | 'fill', color: Color) {
  if (mark === 'fill') { rectangle(canvas, rect, color); return }
  const { page, geometry } = canvas
  const { xPt, yPt, widthPt, heightPt } = rect
  const thickness = Math.min(1.5, widthPt / 8, heightPt / 8) / geometry.unit
  const point = (x: number, y: number) => overlayPoint(geometry, xPt + widthPt * x, yPt + heightPt * y)
  const line = (start: { x: number; y: number }, end: { x: number; y: number }) => page.drawLine({ start, end, thickness, color })
  if (mark === 'check') {
    const bend = point(0.42, 0.25)
    line(point(0.17, 0.5), bend)
    line(bend, point(0.83, 0.76))
  } else {
    line(point(0.19, 0.2), point(0.81, 0.8))
    line(point(0.19, 0.8), point(0.81, 0.2))
  }
}

function drawQr(canvas: OverlayCanvasPage, placement: OverlayPlacement, qr: NonNullable<ReturnType<OverlayPaintInput['encodeQr']>>) {
  const { size, modules } = qr
  if (!Number.isInteger(size) || size < 1 || size > 177 || modules.length !== size * size) return
  const { rect, align } = placement
  const extent = Math.min(rect.widthPt, rect.heightPt)
  const x = rect.xPt + (rect.widthPt - extent) * horizontalOffset[align]
  const y = rect.yPt + (rect.heightPt - extent) / 2
  const quiet = 4
  const pitch = extent / (size + quiet * 2)
  rectangle(canvas, { xPt: x, yPt: y, widthPt: extent, heightPt: extent }, white)
  for (let row = 0; row < size; row++) {
    let runStart: number | undefined
    for (let col = 0; col <= size; col++) {
      const dark = col < size && modules[row * size + col] === 1
      if (dark) runStart ??= col
      else if (runStart !== undefined) {
        rectangle(canvas, { xPt: x + (runStart + quiet) * pitch, yPt: y + (size + quiet - row - 1) * pitch,
          widthPt: (col - runStart) * pitch, heightPt: pitch }, black)
        runStart = undefined
      }
    }
  }
}

export function createOverlayPainter(canvas: OverlayCanvasPage, { document, font, baseSizePt, color, readImage, encodeQr, measureGlyph, signal }: OverlayPaintInput) {
  const value = Number.parseInt(color.slice(1), 16)
  const ink = rgb((value >>> 16) / 255, ((value >>> 8) & 255) / 255, (value & 255) / 255)
  return async (placement: OverlayPlacement, binding: ResolvedOverlayBinding) => {
    signal.throwIfAborted()
    const { rect, align, fit, fontSizePt, charSpacingPt } = placement
    const sizePt = fontSizePt ?? baseSizePt
    switch (binding.kind) {
      case 'text':
        if (charSpacingPt) {
          ensureOverlayGlyphs(font, binding.value)
          drawBoxedText(canvas, binding.value, font, ink, { rect, align, sizePt, pitchPt: charSpacingPt, measureGlyph })
        } else drawOverlayText(canvas, binding.value, font, ink, { rect, align, sizePt, fit })
        break
      case 'mark': stampMark(canvas, rect, binding.mark, ink); break
      case 'image': {
        const source = await readImage(binding.key)
        signal.throwIfAborted()
        if (!source) return
        const image = source.mime === 'image/png' ? await document.embedPng(source.bytes) : await document.embedJpg(source.bytes)
        signal.throwIfAborted()
        const { width, height } = image.scaleToFit(rect.widthPt, rect.heightPt)
        const { page, geometry } = canvas
        const origin = overlayPoint(geometry, rect.xPt + (rect.widthPt - width) * horizontalOffset[align], rect.yPt + (rect.heightPt - height) / 2)
        page.drawImage(image, { ...origin, width: width / geometry.unit, height: height / geometry.unit, rotate: degrees(geometry.rotation) })
        break
      }
      case 'qr': {
        const qr = encodeQr(binding.value)
        if (qr) drawQr(canvas, placement, qr)
        break
      }
    }
  }
}
