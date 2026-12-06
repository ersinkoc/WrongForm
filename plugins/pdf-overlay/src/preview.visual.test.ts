/// <reference types="node" />
import { extractPdfVisualText, rasterizeGrayscalePdfVisual } from '@wrongform/testing/pdf-visual'
import { degrees, PDFDocument, PDFName, PDFNumber, StandardFonts } from 'pdf-lib'
import { expect, test } from 'vitest'
import { prepareOverlayPreviewPage } from './preview.js'

test('rejects cancelled and missing preview pages', async () => {
  const document = await PDFDocument.create()
  document.addPage([210, 297])
  const source = await document.save()
  await expect(prepareOverlayPreviewPage(source, 1, new AbortController().signal)).rejects.toBeInstanceOf(RangeError)
  await expect(prepareOverlayPreviewPage(source, 0, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
})

test.runIf(process.env.WRONGFORM_PDF_VISUAL === '1')('rasterizes the selected cropped and rotated page at its physical UserUnit size', async () => {
  const document = await PDFDocument.create()
  const first = document.addPage([100, 100])
  first.drawText('First page', { x: 10, y: 30, size: 12 })
  const second = document.addPage([200, 300])
  second.setCropBox(10, 20, 100, 160)
  second.setRotation(degrees(90))
  second.node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
  const applicant = document.getForm().createTextField('applicant')
  applicant.addToPage(second, { x: 20, y: 100, width: 75, height: 24 })
  applicant.setText('Applicant')
  applicant.defaultUpdateAppearances(await document.embedFont(StandardFonts.Helvetica))
  const source = await document.save()
  const selected = await prepareOverlayPreviewPage(source, 1, new AbortController().signal)
  expect((await PDFDocument.load(selected)).getPageCount()).toBe(1)
  expect(await extractPdfVisualText(selected)).toEqual([expect.stringContaining('Applicant')])
  const raster = await rasterizeGrayscalePdfVisual(selected, {
    dpi: 120, artifact: new URL('../../../test-results/pdf-visual/overlay-preview/page.pdf', import.meta.url),
  })
  expect([raster.width, raster.height]).toEqual([534, 334])
})
