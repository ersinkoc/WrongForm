import { degrees, PDFDocument, PDFName } from 'pdf-lib'
import { expect, test } from 'vitest'
import { createOverlayCanvas, overlayPoint } from './canvas.js'
import { openOverlayPdf } from './source.js'
import type { OverlaySourcePage } from './source.js'

const sourceGeometry: OverlaySourcePage = { index: 0, x: 7, y: 11, width: 100, height: 200, unit: 2, widthPt: 200, heightPt: 400, rotation: 0 }

test('translates physical points for every visible PDF rotation and user unit', () => {
  expect(overlayPoint(sourceGeometry, 40, 100)).toEqual({ x: 27, y: 61 })
  expect(overlayPoint({ ...sourceGeometry, rotation: 90 }, 40, 100)).toEqual({ x: 57, y: 31 })
  expect(overlayPoint({ ...sourceGeometry, rotation: 180 }, 40, 100)).toEqual({ x: 87, y: 161 })
  expect(overlayPoint({ ...sourceGeometry, rotation: 270 }, 40, 100)).toEqual({ x: 57, y: 191 })
})

test('copies the visible drawing into a fresh PDF with the same physical page and rotation', async () => {
  const pdf = await PDFDocument.create()
  const page = pdf.addPage([600, 800])
  page.setCropBox(40, 35, 475, 700)
  page.setRotation(degrees(90))
  page.drawRectangle({ x: 45, y: 45, width: 50, height: 50 })
  pdf.setTitle('Unrelated source metadata')
  pdf.addPage([120, 240])
  const canvas = await createOverlayCanvas(await openOverlayPdf(await pdf.save()))
  expect(canvas.pages).toHaveLength(2)
  expect(canvas.pages[0]?.geometry).toMatchObject({ x: 0, y: 0, width: 475, height: 700, widthPt: 700, heightPt: 475, rotation: 90 })
  const output = await PDFDocument.load(await canvas.document.save(), { updateMetadata: false })
  expect(output.getTitle()).toBeUndefined()
  expect(output.getPage(0).node.Resources()?.has(PDFName.of('XObject'))).toBe(true)
  expect(output.getPage(0).getRotation().angle).toBe(90)
  expect(output.getPage(1).getSize()).toEqual({ width: 120, height: 240 })
})
