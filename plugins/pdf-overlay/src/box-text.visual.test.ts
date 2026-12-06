/// <reference types="node" />
import { rasterizeGrayscalePdfVisual } from '@wrongform/testing/pdf-visual'
import { degrees, grayscale, PDFDocument, StandardFonts } from 'pdf-lib'
import { expect, test } from 'vitest'
import { drawBoxedText } from './box-text.js'
import { createOverlayCanvas, overlayPoint } from './canvas.js'
import { openOverlayPdf } from './source.js'

const artifact = new URL('../../../test-results/pdf-visual/overlay-boxes/application.pdf', import.meta.url)
const dpi = 120
const pitchPt = 18
const chars = '01234567890'
const target = { xPt: 58, yPt: 310, widthPt: chars.length * pitchPt, heightPt: 24 }

test.runIf(process.env.WRONGFORM_PDF_VISUAL === '1')('centers all digits of a sample reference within half a millimeter on a cropped rotated PDF', async () => {
  const original = await PDFDocument.create()
  const page = original.addPage([500, 700])
  page.setCropBox(20, 30, 420, 600)
  page.setRotation(degrees(90))
  const { pages: [geometry] } = await openOverlayPdf(await original.save())
  if (!geometry) return expect.unreachable('Expected source geometry')
  for (let index = 0; index < chars.length; index++) {
    const point = overlayPoint(geometry, target.xPt + pitchPt * index, target.yPt)
    page.drawRectangle({ ...point, width: pitchPt, height: target.heightPt, borderWidth: 0.6, borderColor: grayscale(0.65), rotate: degrees(90) })
  }
  const canvas = await createOverlayCanvas(await openOverlayPdf(await original.save()))
  const [canvasPage] = canvas.pages
  if (!canvasPage) return expect.unreachable('Expected a printable page')
  const font = await canvas.document.embedFont(StandardFonts.Courier)
  drawBoxedText(canvasPage, chars, font, grayscale(0), { rect: target, pitchPt, sizePt: 16, align: 'left' })
  const raster = await rasterizeGrayscalePdfVisual(await canvas.document.save(), { artifact, dpi })
  expect([raster.width, raster.height]).toEqual([1000, 700])
  const scale = dpi / 72
  const tolerance = 0.5 * dpi / 25.4
  const top = Math.floor((canvasPage.geometry.heightPt - target.yPt - target.heightPt) * scale)
  const bottom = Math.ceil((canvasPage.geometry.heightPt - target.yPt) * scale)
  for (let index = 0; index < chars.length; index++) {
    const cell = target.xPt + pitchPt * index
    const left = Math.floor(cell * scale)
    const right = Math.ceil((cell + pitchPt) * scale)
    let minX = right
    let maxX = left
    let minY = bottom
    let maxY = top
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        if ((raster.pixels[y * raster.width + x] ?? 255) > 85) continue
        minX = Math.min(minX, x)
        maxX = Math.max(maxX, x)
        minY = Math.min(minY, y)
        maxY = Math.max(maxY, y)
      }
    }
    expect(maxX).toBeGreaterThan(minX)
    expect(maxY).toBeGreaterThan(minY)
    expect(Math.abs((minX + maxX + 1) / 2 - (cell + pitchPt / 2) * scale)).toBeLessThanOrEqual(tolerance)
    expect(Math.abs((minY + maxY + 1) / 2 - (canvasPage.geometry.heightPt - target.yPt - target.heightPt / 2) * scale)).toBeLessThanOrEqual(tolerance)
  }
})
