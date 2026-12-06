/// <reference types="node" />
import { extractPdfVisualText, loadNotoVisualFont } from '@wrongform/testing/pdf-visual'
import { PDFDocument } from 'pdf-lib'
import { expect, test } from 'vitest'
import { embedOverlayFont, ensureOverlayGlyphs } from './fonts.js'

const sample = 'Çığ Şükrü · Ödeme 125 ₺ · Γραφείο'

test.runIf(process.env.WRONGFORM_PDF_VISUAL === '1')('embeds a compact Noto subset and extracts Turkish and Greek text intact', async () => {
  const fontData = await loadNotoVisualFont('sans')
  const document = await PDFDocument.create({ updateMetadata: false })
  const page = document.addPage([595, 842])
  const font = await embedOverlayFont(document, 'sans', { sans: fontData })
  ensureOverlayGlyphs(font, sample)
  page.drawText(sample, { font, x: 24, y: 792, size: 15 })
  const pdf = await document.save({ useObjectStreams: false })
  expect(Buffer.from(pdf).toString('latin1')).toContain('/WFNTSN+NotoSans-Regular')
  expect(pdf.length).toBeLessThan(fontData.length / 4)
  expect(await extractPdfVisualText(pdf)).toEqual([expect.stringContaining(sample)])
})
