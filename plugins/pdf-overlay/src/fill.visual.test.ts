/// <reference types="node" />
import { extractPdfVisualText, loadNotoVisualFont, rasterizeGrayscalePdfVisual } from '@wrongform/testing/pdf-visual'
import { degrees, grayscale, PDFDocument } from 'pdf-lib'
import { expect, test, vi } from 'vitest'
import { overlayPoint } from './canvas.js'
import { renderOverlayPdf } from './fill.js'
import type { OverlayTemplate } from './model.js'
import { openOverlayPdf } from './source.js'

const artifact = new URL('../../../test-results/pdf-visual/overlay-combined/basvuru.pdf', import.meta.url)
const digits = '01234567890'
const pitch = 16
const boxes = { xPt: 45, yPt: 180, widthPt: digits.length * pitch, heightPt: 22 }
const dpi = 120

test.runIf(process.env.WRONGFORM_PDF_VISUAL === '1')('produces one PDF with the frozen source, a cropped rotated box line, QR and selectable Turkish AcroForm text', async () => {
  const base = await PDFDocument.create()
  const front = base.addPage([300, 450])
  front.setCropBox(30, 40, 240, 370)
  front.setRotation(degrees(90))
  const formPage = base.addPage([350, 240])
  base.getForm().createTextField('applicant').addToPage(formPage, { x: 25, y: 120, width: 230, height: 24 })
  const { pages: [geometry] } = await openOverlayPdf(await base.save())
  if (!geometry) return expect.unreachable('Expected rotated source page')
  for (let index = 0; index < digits.length; index++) {
    front.drawRectangle({ ...overlayPoint(geometry, boxes.xPt + pitch * index, boxes.yPt), width: pitch, height: boxes.heightPt,
      borderWidth: 0.6, borderColor: grayscale(0.65), rotate: degrees(90) })
  }
  const source = await base.save()
  const original = source.slice()
  const definition: OverlayTemplate = {
    baseFileId: 'fil_01J3PQ4ZVY9QWSG5JDT9HGTAB0',
    pages: [{ index: 0, widthPt: 370, heightPt: 240 }, { index: 1, widthPt: 350, heightPt: 240 }],
    font: { family: 'mono', sizePt: 16, color: '#000000' },
    acroForm: { mapping: { applicant: { kind: 'field', key: 'name' } } },
    placements: [
      { id: 'boxes', page: 0, align: 'left', fit: 'shrink', rect: boxes, charSpacingPt: pitch,
        binding: { kind: 'field', key: 'number', format: 'digits' } },
      { id: 'qr', page: 0, align: 'center', fit: 'shrink', rect: { xPt: 250, yPt: 35, widthPt: 70, heightPt: 70 },
        binding: { kind: 'qr', content: 'verify' } },
    ],
  }
  const encodeQr = vi.fn(() => ({ size: 3, modules: Uint8Array.of(1, 0, 1, 0, 1, 0, 1, 0, 1) }))
  const pdf = await renderOverlayPdf({ definition, source, fonts: { mono: await loadNotoVisualFont('mono') },
    signal: new AbortController().signal, locale: 'tr', values: { name: 'Gökçe Başvuru', number: '0123-456-7890' },
    context: {}, functions: new Map(), display: () => undefined, readImage: () => undefined, encodeQr,
    verificationUrl: 'https://example.test/v/1ABCDEFGHJ',
  })
  expect(source).toEqual(original)
  expect(encodeQr).toHaveBeenCalledExactlyOnceWith('https://example.test/v/1ABCDEFGHJ')
  const output = await PDFDocument.load(pdf)
  expect(output.getPageCount()).toBe(2)
  expect(output.catalog.getAcroForm()).toBeUndefined()
  expect((await extractPdfVisualText(pdf)).at(-1)).toContain('Gökçe Başvuru')

  const { width, height, pixels } = await rasterizeGrayscalePdfVisual(pdf, { dpi, artifact })
  expect([width, height]).toEqual([617, 400])
  const scale = dpi / 72
  const tolerance = 0.5 * dpi / 25.4
  const viewportY = geometry.heightPt - boxes.yPt - boxes.heightPt / 2
  for (let index = 0; index < digits.length; index++) {
    const centerX = boxes.xPt + pitch * (index + 0.5)
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (let y = Math.floor((viewportY - boxes.heightPt / 2) * scale); y < (viewportY + boxes.heightPt / 2) * scale; y++) {
      for (let x = Math.floor((centerX - pitch / 2) * scale); x < (centerX + pitch / 2) * scale; x++) {
        if ((pixels[y * width + x] ?? 255) > 85) continue
        minX = Math.min(minX, x)
        maxX = Math.max(maxX, x)
        minY = Math.min(minY, y)
        maxY = Math.max(maxY, y)
      }
    }
    expect(Math.abs((minX + maxX + 1) / 2 - centerX * scale)).toBeLessThanOrEqual(tolerance)
    expect(Math.abs((minY + maxY + 1) / 2 - viewportY * scale)).toBeLessThanOrEqual(tolerance)
  }
  expect(pixels[Math.floor(170 * scale) * width + Math.floor(285 * scale)]).toBeLessThan(80)
})
