import { PDFDocument, StandardFonts } from 'pdf-lib'
import { expect, test } from 'vitest'
import { boxedGlyphs } from './box-text.js'

const rect = { xPt: 20, yPt: 30, widthPt: 50, heightPt: 20 }

test('centers each character on its assigned box and truncates excess input', async () => {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Courier)
  const result = boxedGlyphs('0123456789', font, { rect, pitchPt: 10, sizePt: 14, align: 'left' })
  expect(result.map(item => item.character).join('')).toBe('01234')
  expect(result.map(item => item.x + font.widthOfTextAtSize(item.character, item.size) / 2)).toEqual([25, 35, 45, 55, 65])
  expect(result.map(item => item.y + font.heightAtSize(item.size, { descender: false }) / 2)).toEqual([40, 40, 40, 40, 40])
})

test('aligns the block within spare cells and shrinks glyphs to the available size', async () => {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Courier)
  const glyphs = boxedGlyphs('10', font, { rect, pitchPt: 10, sizePt: 40, align: 'right' })
  expect(glyphs.map(item => item.x + font.widthOfTextAtSize(item.character, item.size) / 2)).toEqual([55, 65])
  expect(glyphs.every(item => item.size < 40)).toBe(true)
})
