import type { PdfRect } from '@wrongform/plugin-sdk'
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFSignature, PDFString, StandardFonts } from 'pdf-lib'

const slotBytes = 32 * 1024
const maxPdfBytes = 32 * 1024 * 1024
const signatureRange = [0, 1111111111, 2222222222, 3333333333] as const
const encode = new TextEncoder()
type VisibleSignature = { readonly page: number; readonly rect: PdfRect }

export interface PdfSignatureOptions {
  readonly reason: string
  readonly signedAt: Date
  readonly visible?: VisibleSignature
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

function uniqueOffset(pdf: string, marker: string) {
  const found = pdf.indexOf(marker)
  if (found < 0 || pdf.indexOf(marker, found + marker.length) !== -1) throw new Error('The PDF signature slot was lost or duplicated')
  return found
}

function requireUnsigned(document: PDFDocument) {
  for (const [, object] of document.context.enumerateIndirectObjects()) {
    if (object instanceof PDFDict && object.has(PDFName.of('ByteRange'))) {
      throw new Error('The source PDF already contains a signature')
    }
  }
  const existingForm = document.catalog.getAcroForm()
  if (existingForm?.dict.has(PDFName.of('XFA'))) throw new Error('XFA documents cannot be signed')
  if (existingForm) {
    for (const field of document.getForm().getFields()) {
      if (field instanceof PDFSignature && field.acroField.dict.has(PDFName.of('V'))) {
        throw new Error('The source PDF already contains a signature')
      }
    }
  }
}

async function appearance(document: PDFDocument, { wPt, hPt }: PdfRect) {
  const font = await document.embedFont(StandardFonts.Helvetica)
  const caption = 'Digitally signed'
  const size = Math.min(10, hPt * 0.55, wPt * 0.85 / font.widthOfTextAtSize(caption, 1))
  const textWidth = font.widthOfTextAtSize(caption, size)
  const [width, height, textSize, left, bottom] = [wPt, hPt, size, (wPt - textWidth) / 2, (hPt - size) / 2]
    .map(value => PDFNumber.of(value).toString())
  const stream = document.context.flateStream(
    `q 0.94 0.97 1 rg 0 0 ${width} ${height} re f 0.09 0.22 0.44 rg BT /F ${textSize} Tf 1 0 0 1 ${left} ${bottom} Tm ${font.encodeText(caption)} Tj ET Q`,
    { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, wPt, hPt], Resources: { Font: { F: font.ref } } },
  )
  return document.context.register(stream)
}

function signaturePage(document: PDFDocument, visible: VisibleSignature | undefined) {
  const number = visible?.page ?? 1
  const page = document.getPages()[number - 1]
  if (!Number.isInteger(number) || !page) throw new Error('The signature page does not exist')
  if (visible) {
    const { xPt, yPt, wPt, hPt } = visible.rect
    const { x, y, width, height } = page.getCropBox()
    if (![xPt, yPt, wPt, hPt].every(Number.isFinite) || wPt <= 0 || hPt <= 0 || xPt < x || yPt < y ||
        xPt + wPt > x + width || yPt + hPt > y + height) throw new Error('The signature rectangle lies outside the page')
  }
  return page
}

/**
 * Assemble one signed PDF revision. The callback receives the two detached
 * byte ranges after their final offsets are written and returns CMS DER.
 */
export async function signPdf(pdf: Uint8Array, options: PdfSignatureOptions,
  signDetached: (ranges: readonly [Uint8Array, Uint8Array]) => Promise<Uint8Array>): Promise<Uint8Array> {
  if (pdf.byteLength > maxPdfBytes) throw new Error('The PDF is too large to sign')
  if (!Number.isFinite(options.signedAt.getTime())) throw new Error('The signature date is invalid')
  const document = await PDFDocument.load(pdf, { updateMetadata: false })
  requireUnsigned(document)
  const page = signaturePage(document, options.visible)
  const context = document.context
  const nonce = hex(crypto.getRandomValues(new Uint8Array(16)))
  const contents = PDFHexString.of(nonce.padEnd(slotBytes * 2, '0'))
  const byteRange = context.obj([...signatureRange])
  const signature = context.register(context.obj({
    Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: 'ETSI.CAdES.detached',
    ByteRange: byteRange, Contents: contents, Reason: PDFHexString.fromText(options.reason),
    M: PDFString.fromDate(options.signedAt),
  }))
  const rect = options.visible?.rect
  const widget = context.register(context.obj({
    Type: 'Annot', Subtype: 'Widget', FT: 'Sig', F: 4, P: page.ref, V: signature,
    T: PDFString.of(`WrongFormSignature-${nonce}`),
    Rect: rect ? [rect.xPt, rect.yPt, rect.xPt + rect.wPt, rect.yPt + rect.hPt] : [0, 0, 0, 0],
    ...(rect && { AP: { N: await appearance(document, rect) } }),
  }))
  const form = document.catalog.getOrCreateAcroForm()
  form.addField(widget)
  form.dict.set(PDFName.of('SigFlags'), PDFNumber.of(3))
  page.node.addAnnot(widget)

  const output = await document.save({ useObjectStreams: false, updateFieldAppearances: false })
  if (output.byteLength > maxPdfBytes) throw new Error('The signed PDF would exceed the output limit')
  const serialized = new TextDecoder('latin1').decode(output)
  const rangeToken = byteRange.toString()
  const rangeStart = uniqueOffset(serialized, '/ByteRange ' + rangeToken) + '/ByteRange '.length
  const contentsStart = uniqueOffset(serialized, '/Contents ' + contents.toString()) + '/Contents '.length
  const contentsEnd = contentsStart + contents.sizeInBytes()
  const ranges = `[0 ${contentsStart} ${contentsEnd} ${output.length - contentsEnd}]`
  if (ranges.length > rangeToken.length) throw new Error('The PDF signature byte range is too large')
  output.set(encode.encode(ranges.padEnd(rangeToken.length, ' ')), rangeStart)
  const cms = await signDetached([output.slice(0, contentsStart), output.slice(contentsEnd)])
  if (cms.byteLength === 0 || cms.byteLength > slotBytes) throw new Error('The CMS signature does not fit the PDF signature slot')
  output.set(encode.encode(hex(cms).padEnd(slotBytes * 2, '0')), contentsStart + 1)
  return output
}
