import { PDFDocument, StandardFonts } from 'pdf-lib'
import { expect, test } from 'vitest'
import { embedOverlayFont, ensureOverlayGlyphs } from './fonts.js'

test('requires font bytes and reports visible glyphs missing from the selected font', async () => {
  const document = await PDFDocument.create()
  await expect(embedOverlayFont(document, 'mono', { sans: new Uint8Array(1) })).rejects.toMatchObject({ code: 'missing_font' })
  const builtin = await document.embedFont(StandardFonts.Helvetica)
  expect(() => ensureOverlayGlyphs(builtin, 'Proof\nresponse')).not.toThrow()
  expect(() => ensureOverlayGlyphs(builtin, 'Ğ')).toThrow('does not cover this text')
})
