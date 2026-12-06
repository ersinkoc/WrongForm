/// <reference types="node" />
import { rasterizeGrayscalePdfVisual } from '@wrongform/testing/pdf-visual'
import { degrees, grayscale, PDFDocument, StandardFonts } from 'pdf-lib'
import { expect, test } from 'vitest'
import { createOverlayCanvas } from './canvas.js'
import { openOverlayPdf } from './source.js'
import { drawOverlayText } from './text.js'

const artifact = new URL('../../../test-results/pdf-visual/overlay-text/clipped.pdf', import.meta.url)

test.runIf(process.env.WRONGFORM_PDF_VISUAL === '1')('clips oversized text to the rectangle on a rotated page', async () => {
  const source = await PDFDocument.create()
  source.addPage([180, 240]).setRotation(degrees(90))
  const canvas = await createOverlayCanvas(await openOverlayPdf(await source.save()))
  const [canvasPage] = canvas.pages
  if (!canvasPage) return expect.unreachable('Expected an overlay page')
  const font = await canvas.document.embedFont(StandardFonts.Helvetica)
  drawOverlayText(canvasPage, 'Submission preview that extends past the field\nand then continues below it', font, grayscale(0), {
    rect: { xPt: 20, yPt: 28, widthPt: 100, heightPt: 18 }, align: 'left', fit: 'clip', sizePt: 22,
  })
  const { width, height, pixels } = await rasterizeGrayscalePdfVisual(await canvas.document.save(), { artifact, dpi: 144 })
  let expectedPixels = 0
  let outsidePixels = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if ((pixels[y * width + x] ?? 255) > 85) continue
      if (x >= 40 && x < 240 && y >= 268 && y < 304) expectedPixels++
      else outsidePixels++
    }
  }
  expect(expectedPixels).toBeGreaterThan(500)
  expect(outsidePixels).toBe(0)
})
