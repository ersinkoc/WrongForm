/// <reference types="node" />
import { comparePdfVisual, extractPdfVisualText, rasterizeGrayscalePdfVisual } from '@wrongform/testing/pdf-visual'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { expect, test } from 'vitest'
import { createOverlayCanvas } from './canvas.js'
import { createOverlayPainter } from './paint.js'
import { openOverlayPdf } from './source.js'
import type { OverlayPlacement } from './model.js'

const image = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC'), mark => mark.charCodeAt(0))
const artifact = new URL('../../../test-results/pdf-visual/overlay-manual/placements.pdf', import.meta.url)

function placement(id: string, xPt: number, yPt: number): OverlayPlacement {
  return { id, page: 0, rect: { xPt, yPt, widthPt: 80, heightPt: 50 }, align: 'center', fit: 'shrink', binding: { kind: 'field', key: id } }
}

test.runIf(process.env.WRONGFORM_PDF_VISUAL === '1')('draws text, a mark, an image and a QR matrix into distinct PDF regions', async () => {
  const base = await PDFDocument.create()
  base.addPage([200, 200])
  const canvas = await createOverlayCanvas(await openOverlayPdf(await base.save()))
  const [canvasPage] = canvas.pages
  if (!canvasPage) return expect.unreachable('Expected the output page')
  const document = canvas.document
  const font = await document.embedFont(StandardFonts.Helvetica)
  const paint = createOverlayPainter(canvasPage, { document, font, baseSizePt: 14, color: '#000000', signal: new AbortController().signal,
    readImage: () => ({ bytes: image, mime: 'image/png' }),
    encodeQr: () => ({ size: 3, modules: Uint8Array.of(1, 0, 1, 0, 1, 0, 1, 0, 1) }),
  })
  await paint(placement('title', 10, 140), { kind: 'text', value: 'Application' })
  await paint(placement('approval', 110, 140), { kind: 'mark', mark: 'check' })
  await paint(placement('photo', 10, 30), { kind: 'image', key: 'photo' })
  await paint(placement('qr', 110, 30), { kind: 'qr', value: 'proof' })
  const pdf = await document.save()
  expect(await extractPdfVisualText(pdf)).toEqual([expect.stringContaining('Application')])
  const { width, height, pixels } = await rasterizeGrayscalePdfVisual(pdf, { dpi: 144, artifact })
  expect([width, height]).toEqual([400, 400])
  const pixel = (xPt: number, yPt: number) => pixels[Math.floor((200 - yPt) * 2) * width + Math.floor(xPt * 2)]
  expect(pixel(150, 55)).toBeLessThan(80)
  expect(pixel(128, 55)).toBeGreaterThan(240)
  expect(pixel(50, 55)).toBeLessThan(240)
  expect(pixel(11, 55)).toBeGreaterThan(240)
  const { pages } = await comparePdfVisual(pdf, {
    artifact, references: [new URL('../test/baselines/manual/1.png', import.meta.url)],
  })
  expect(pages).toHaveLength(1)
  expect(pages[0]?.difference ?? 1).toBeLessThanOrEqual(0.001)
  const signal = AbortSignal.abort()
  const cancelled = createOverlayPainter(canvasPage, { document, font, baseSizePt: 14, color: '#000000', signal,
    readImage: () => undefined, encodeQr: () => undefined,
  })
  await expect(cancelled(placement('qr', 110, 30), { kind: 'qr', value: 'proof' })).rejects.toMatchObject({ name: 'AbortError' })
})
