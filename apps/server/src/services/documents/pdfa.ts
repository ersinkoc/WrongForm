import { createHash } from 'node:crypto'
import { escapeHtml } from '@oxog/strkit'
import { WfError } from '@wrongform/kernel'
import { PDFDocument, PDFHexString, PDFName, PDFString } from 'pdf-lib'

function standardRgb(profile: Uint8Array) {
  const size = new DataView(profile.buffer, profile.byteOffset, profile.byteLength)
  return size.byteLength >= 128 && size.getUint32(0) === profile.length &&
    size.getUint32(16) === 0x52474220 && size.getUint32(36) === 0x61637370
}

function xmpText(document: PDFDocument, date: string) {
  const title = document.getTitle()
  const author = document.getAuthor()
  const subject = document.getSubject()
  const keywords = document.getKeywords()
  const creator = document.getCreator()
  const producer = document.getProducer()
  return new TextEncoder().encode([
    '<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>',
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"',
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/"',
    'xmlns:xmp="http://ns.adobe.com/xap/1.0/">',
    '<pdfaid:part>2</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance>',
    '<dc:format>application/pdf</dc:format>',
    title ? `<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${escapeHtml(title)}</rdf:li></rdf:Alt></dc:title>` : '',
    author ? `<dc:creator><rdf:Seq><rdf:li>${escapeHtml(author)}</rdf:li></rdf:Seq></dc:creator>` : '',
    subject ? `<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${escapeHtml(subject)}</rdf:li></rdf:Alt></dc:description>` : '',
    keywords ? `<pdf:Keywords>${escapeHtml(keywords)}</pdf:Keywords>` : '',
    creator ? `<xmp:CreatorTool>${escapeHtml(creator)}</xmp:CreatorTool>` : '',
    producer ? `<pdf:Producer>${escapeHtml(producer)}</pdf:Producer>` : '',
    `<xmp:CreateDate>${date}</xmp:CreateDate><xmp:ModifyDate>${date}</xmp:ModifyDate><xmp:MetadataDate>${date}</xmp:MetadataDate>`,
    '</rdf:Description></rdf:RDF></x:xmpmeta>',
    '<?xpacket end="w"?>',
  ].join('\n'))
}

export async function archiveAutomaticPdf(pdf: Uint8Array, profile: Uint8Array, { createdAt, signal }: {
  readonly createdAt: Date
  readonly signal: AbortSignal
}) {
  signal.throwIfAborted()
  if (!standardRgb(profile)) throw new WfError('documents.invalid_color_profile', 'The archival RGB output profile is invalid')
  const document = await PDFDocument.load(pdf, { updateMetadata: false })
  signal.throwIfAborted()
  document.setCreationDate(createdAt)
  document.setModificationDate(createdAt)

  const { context, catalog } = document
  const created = createdAt.toISOString()
  const id = PDFHexString.of(createHash('sha256').update(pdf).update(profile).update(created).digest('hex').slice(0, 32))
  context.trailerInfo.ID = context.obj([id, id])
  const stream = context.register(context.flateStream(profile, { N: 3, Alternate: PDFName.of('DeviceRGB') }))
  const intent = context.register(context.obj({
    Type: 'OutputIntent', S: 'GTS_PDFA1', OutputConditionIdentifier: PDFString.of('sRGB IEC61966-2.1'),
    Info: PDFString.of('sRGB IEC61966-2.1'), DestOutputProfile: stream,
  }))
  const xmp = context.register(context.stream(xmpText(document, created), { Type: 'Metadata', Subtype: 'XML' }))
  catalog.set(PDFName.of('OutputIntents'), context.obj([intent]))
  catalog.set(PDFName.of('Metadata'), xmp)
  const result = await document.save()
  signal.throwIfAborted()
  return result
}
