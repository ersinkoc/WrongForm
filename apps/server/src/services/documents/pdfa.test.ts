import { readFile } from 'node:fs/promises'
import { decodePDFRawStream, PDFArray, PDFDocument, PDFName, PDFRawStream, rgb } from 'pdf-lib'
import { expect, test } from 'vitest'
import { archiveAutomaticPdf } from './pdfa.js'

const profile = new URL('../../../../../assets/icc/sRGB.icc', import.meta.url)
const createdAt = new Date('2026-03-16T08:30:12Z')

test('writes coherent XMP and one sRGB output intent without changing source page geometry or bytes', async () => {
  const original = await PDFDocument.create()
  original.setTitle('Başvuru & <arşiv>')
  original.addPage([595, 842]).drawRectangle({ x: 20, y: 30, width: 30, height: 20, color: rgb(0.2, 0.4, 0.6) })
  const input = await original.save()
  const frozen = input.slice()
  const options = { createdAt, signal: new AbortController().signal }
  const icc = await readFile(profile)
  const output = await archiveAutomaticPdf(input, icc, options)
  expect(input).toEqual(frozen)
  expect(await archiveAutomaticPdf(input, icc, options)).toEqual(output)
  const archived = await PDFDocument.load(output, { updateMetadata: false })
  expect(archived.getTitle()).toBe('Başvuru & <arşiv>')
  expect(archived.getCreationDate()).toEqual(createdAt)
  expect(archived.getModificationDate()).toEqual(createdAt)
  expect(archived.getPage(0).getSize()).toEqual({ width: 595, height: 842 })
  const id = archived.context.trailerInfo.ID
  expect(id instanceof PDFArray && id.size()).toBe(2)
  expect(archived.catalog.get(PDFName.of('OutputIntents'))).toBeDefined()
  const xmp = archived.catalog.lookup(PDFName.of('Metadata'))
  if (!(xmp instanceof PDFRawStream)) expect.unreachable('Missing XMP stream')
  const xml = new TextDecoder().decode(decodePDFRawStream(xmp).decode())
  expect(xml).toContain('<pdfaid:part>2</pdfaid:part>')
  expect(xml).toContain('<pdfaid:conformance>B</pdfaid:conformance>')
  expect(xml).toContain('Başvuru &amp; &lt;arşiv&gt;')
  expect(xml).toContain('2026-03-16T08:30:12.000Z')
})

test('rejects invalid ICC data and an aborted conversion', async () => {
  const original = await PDFDocument.create()
  original.addPage()
  const pdf = await original.save()
  await expect(archiveAutomaticPdf(pdf, new Uint8Array(0), { createdAt, signal: new AbortController().signal }))
    .rejects.toMatchObject({ code: 'documents.invalid_color_profile' })
  await expect(archiveAutomaticPdf(pdf, await readFile(profile), { createdAt, signal: AbortSignal.abort() }))
    .rejects.toMatchObject({ name: 'AbortError' })
})
