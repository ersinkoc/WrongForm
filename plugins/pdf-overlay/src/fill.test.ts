import { PDFDocument } from 'pdf-lib'
import { expect, test } from 'vitest'
import { renderOverlayPdf } from './fill.js'

test('rejects invalid definitions, mismatched source pages and cancelled work before using assets', async () => {
  const document = await PDFDocument.create()
  document.addPage([200, 300])
  const source = await document.save()
  const definition = {
    baseFileId: 'fil_01J3PQ4ZVY9QWSG5JDT9HGTAB0',
    pages: [{ index: 0, widthPt: 300, heightPt: 200 }],
    placements: [],
    font: { family: 'sans', sizePt: 12, color: '#000000' },
  }
  const input = {
    definition, source, fonts: {}, values: {}, locale: 'tr', context: {}, functions: new Map(), signal: new AbortController().signal,
    readImage: () => undefined, display: () => undefined, encodeQr: () => undefined,
  }
  await expect(renderOverlayPdf(input)).rejects.toMatchObject({ code: 'source_geometry' })
  await expect(renderOverlayPdf({ ...input, definition: { ...definition, pages: [] } })).rejects.toMatchObject({ code: 'definition' })
  await expect(renderOverlayPdf({ ...input, signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
})
