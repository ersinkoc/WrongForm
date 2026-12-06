import { PDFDocument, PDFName, PDFNumber, degrees } from 'pdf-lib'
import { expect, test } from 'vitest'
import { openOverlayPdf, overlayMaxBytes } from './source.js'

test('reads visible page intersections, crop origins and clockwise rotations', async () => {
  const pdf = await PDFDocument.create()
  const first = pdf.addPage([600, 800])
  first.setCropBox(40, 35, 475, 700)
  first.setRotation(degrees(90))
  const second = pdf.addPage([300, 400])
  second.setCropBox(-10, -5, 325, 435)
  const { pages } = await openOverlayPdf(await pdf.save())
  expect(pages).toEqual([
    { index: 0, widthPt: 700, heightPt: 475, x: 40, y: 35, width: 475, height: 700, rotation: 90, unit: 1 },
    { index: 1, widthPt: 300, heightPt: 400, x: 0, y: 0, width: 300, height: 400, rotation: 0, unit: 1 },
  ])
})

test('rejects unreadable, encrypted and oversized source data before an overlay can use it', async () => {
  await expect(openOverlayPdf(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))).rejects.toMatchObject({ code: 'invalid' })
  await expect(openOverlayPdf(new Uint8Array(overlayMaxBytes + 1))).rejects.toMatchObject({ code: 'size' })
  const pdf = await PDFDocument.create()
  for (let page = 0; page < 51; page++) pdf.addPage([210, 297])
  await expect(openOverlayPdf(await pdf.save())).rejects.toMatchObject({ code: 'pages' })
  pdf.context.trailerInfo.Encrypt = pdf.context.register(pdf.context.obj({ Filter: 'Standard' }))
  await expect(openOverlayPdf(await pdf.save())).rejects.toMatchObject({ code: 'encrypted' })
})


test('honors PDF user units and rejects a crop window outside the page', async () => {
  const pdf = await PDFDocument.create()
  const page = pdf.addPage([200, 300])
  page.node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
  page.setRotation(degrees(270))
  const { pages } = await openOverlayPdf(await pdf.save())
  expect(pages[0]).toMatchObject({ widthPt: 600, heightPt: 400, unit: 2, rotation: 270 })
  page.setCropBox(220, 320, 40, 40)
  await expect(openOverlayPdf(await pdf.save())).rejects.toMatchObject({ code: 'geometry' })
})
