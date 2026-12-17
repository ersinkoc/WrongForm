import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFSignature } from 'pdf-lib'
import { expect, test, vi } from 'vitest'
import { signPdf } from './pdf-signature.js'

const signedAt = new Date('2026-03-16T12:15:00Z')
const options = { reason: 'Publication approved', signedAt }
const visible = { page: 2, rect: { xPt: 12, yPt: 22, wPt: 115, hPt: 34 } }
const syntheticDer = new Uint8Array([0x30, 0x03, 0x02, 0x01, 0x01])

async function sourcePdf() {
  const doc = await PDFDocument.create()
  doc.addPage([300, 400])
  const page = doc.addPage([300, 400])
  page.setCropBox(10, 20, 200, 300)
  const field = doc.getForm().createTextField('reference')
  field.setText('Keep this value')
  field.addToPage(doc.getPage(0))
  return doc.save()
}

test('signs the entire PDF revision except the contents slot and keeps the existing form', async () => {
  const input = await sourcePdf()
  const original = input.slice()
  const capture = vi.fn<(ranges: readonly [Uint8Array, Uint8Array]) => Promise<Uint8Array>>(async () => syntheticDer)
  const output = await signPdf(input, { ...options, visible }, capture)
  const decoded = new TextDecoder('latin1').decode(output)
  const matched = /\/ByteRange \[0 (\d+) (\d+) (\d+)\]/u.exec(decoded) ?? expect.unreachable('Missing final byte range')
  const start = Number(matched[1])
  const end = Number(matched[2])
  expect(end + Number(matched[3])).toBe(output.byteLength)
  expect(decoded.slice(start, end)).toMatch(/^<30030201010+>$/u)
  expect(capture).toHaveBeenCalledExactlyOnceWith([output.slice(0, start), output.slice(end)])
  expect(input).toEqual(original)

  const signed = await PDFDocument.load(output)
  expect(signed.getForm().getTextField('reference').getText()).toBe('Keep this value')
  const signature = signed.getForm().getFields().find(field => field instanceof PDFSignature) ?? expect.unreachable('Missing signature field')
  const dictionary = signature.acroField.dict.lookup(PDFName.of('V'), PDFDict)
  expect(dictionary.get(PDFName.of('SubFilter'))?.toString()).toBe('/ETSI.CAdES.detached')
  const rect = signature.acroField.dict.lookup(PDFName.of('Rect'), PDFArray)
  expect(Array.from({ length: 4 }, (_, index) => rect.lookup(index, PDFNumber).asNumber())).toEqual([12, 22, 127, 56])
  expect(signature.acroField.dict.has(PDFName.of('AP'))).toBe(true)
  expect(signed.getPage(1).node.Annots()?.size()).toBe(1)
  expect(signed.getPage(0).node.Annots()?.size()).toBe(1)
  await expect(signPdf(output, options, capture)).rejects.toThrow('already contains a signature')
  expect(capture).toHaveBeenCalledTimes(1)
})

test('supports an invisible field and rejects invalid placement before invoking the CMS signer', async () => {
  const input = await sourcePdf()
  const signer = vi.fn(async () => syntheticDer)
  await expect(signPdf(input, { ...options, visible: { ...visible, page: 3 } }, signer)).rejects.toThrow('page does not exist')
  await expect(signPdf(input, { ...options, visible: { ...visible, rect: { ...visible.rect, xPt: 2 } } }, signer)).rejects.toThrow('outside the page')
  expect(signer).not.toHaveBeenCalled()
  const output = await signPdf(input, options, signer)
  const signed = await PDFDocument.load(output)
  const field = signed.getForm().getFields().find(candidate => candidate instanceof PDFSignature) ?? expect.unreachable('Missing invisible signature')
  const rect = field.acroField.dict.lookup(PDFName.of('Rect'), PDFArray)
  expect(Array.from({ length: 4 }, (_, index) => rect.lookup(index, PDFNumber).asNumber())).toEqual([0, 0, 0, 0])
  expect(field.acroField.dict.has(PDFName.of('AP'))).toBe(false)
})

test('rejects empty or oversized detached CMS output', async () => {
  const input = await sourcePdf()
  for (const bytes of [new Uint8Array(), new Uint8Array(32 * 1024 + 1)]) {
    await expect(signPdf(input, options, async () => bytes)).rejects.toThrow('does not fit')
  }
})
