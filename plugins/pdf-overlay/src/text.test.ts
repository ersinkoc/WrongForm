import { PDFDocument, StandardFonts } from 'pdf-lib'
import { expect, test } from 'vitest'
import { layoutOverlayText } from './text.js'

const rect = { xPt: 10, yPt: 20, widthPt: 72, heightPt: 40 }

test('fits explicit lines in both directions and keeps right alignment', async () => {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Courier)
  const lines = layoutOverlayText('Long unbroken label\nConsent', font, { rect, align: 'right', sizePt: 24, fit: 'shrink' })
  expect(lines.map(line => line.text)).toEqual(['Long unbroken label', 'Consent'])
  expect(lines[0]?.sizePt).toBeLessThan(24)
  for (const line of lines) expect(line.xPt + font.widthOfTextAtSize(line.text, line.sizePt)).toBeCloseTo(rect.xPt + rect.widthPt, 8)
  expect(lines[0]?.yPt).toBeGreaterThan(lines[1]?.yPt ?? Infinity)
})

test('wraps on words and breaks long words at a fixed font size', async () => {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Courier)
  const output = layoutOverlayText('One  two\nabcdefghijklm', font, {
    rect: { ...rect, widthPt: 30, heightPt: 100 }, sizePt: 10, align: 'left', fit: 'wrap',
  })
  expect(output.map(line => line.text)).toEqual(['One', 'two', 'abcde', 'fghij', 'klm'])
  expect(output.every(line => line.sizePt === 10 && line.xPt === rect.xPt)).toBe(true)
})

test('keeps the original font size and centers a clipped line', async () => {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Courier)
  const [line] = layoutOverlayText('Long label', font, { rect: { ...rect, widthPt: 10 }, align: 'center', sizePt: 14, fit: 'clip' })
  expect(line?.sizePt).toBe(14)
  expect((line?.xPt ?? 0) + font.widthOfTextAtSize('Long label', 14) / 2).toBeCloseTo(rect.xPt + 5)
})
