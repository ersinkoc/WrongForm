import { degrees, PDFDocument } from 'pdf-lib'
import type { PDFPage } from 'pdf-lib'
import type { openOverlayPdf, OverlaySourcePage } from './source.js'

export interface OverlayCanvasPage {
  readonly page: PDFPage
  readonly geometry: OverlaySourcePage
}

export function overlayPoint({ x, y, width, height, rotation, unit }: OverlaySourcePage, xPt: number, yPt: number) {
  const horizontal = xPt / unit
  const vertical = yPt / unit
  switch (rotation) {
    case 90: return { x: x + width - vertical, y: y + horizontal }
    case 180: return { x: x + width - horizontal, y: y + height - vertical }
    case 270: return { x: x + vertical, y: y + height - horizontal }
    default: return { x: x + horizontal, y: y + vertical }
  }
}

export async function createOverlayCanvas(source: Awaited<ReturnType<typeof openOverlayPdf>>) {
  await source.document.flush()
  const document = await PDFDocument.create({ updateMetadata: false })
  const pages: OverlayCanvasPage[] = []
  for (const geometry of source.pages) {
    const { index, x, y, width, height, unit, rotation } = geometry
    const visibleWidth = width * unit
    const visibleHeight = height * unit
    const page = document.addPage([visibleWidth, visibleHeight])
    page.setRotation(degrees(rotation))
    const original = source.document.getPage(index)
    if (original.node.Contents()) {
      const image = await document.embedPage(original, { left: x, bottom: y, right: x + width, top: y + height })
      page.drawPage(image, { x: 0, y: 0, width: visibleWidth, height: visibleHeight })
    }
    pages.push({ page, geometry: { ...geometry, x: 0, y: 0, width: visibleWidth, height: visibleHeight, unit: 1 } })
  }
  return { document, pages }
}
