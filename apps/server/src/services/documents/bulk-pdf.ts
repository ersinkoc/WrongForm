import { mkdtemp, open, rm } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WfError } from '@wrongform/kernel'
import { PDFArray, PDFContext, PDFDict, PDFDocument, PDFName, PDFNumber, PDFObjectCopier, PDFPageLeaf, PDFRef, PDFStream } from 'pdf-lib'
import type { PDFObject } from 'pdf-lib'
import { isDocumentPdf } from './pdf-bytes.js'

const sourceLimit = 1_000
const maxReferenceOffset = 9_999_999_999
const referenceWidth = 20
const referenceReadSize = 64 * 1024
const header = Buffer.from('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n', 'latin1')
const objectEnd = Buffer.from('\nendobj\n', 'ascii')
const freeReference = '0000000000 00000 f \n'

function pdfObjectParts(value: PDFObject, base: number, parts: Uint8Array[]) {
  const append = (text: string) => parts.push(Buffer.from(text, 'ascii'))
  if (value instanceof PDFRef) {
    append(`${base + value.objectNumber} 0 R`)
  } else if (value instanceof PDFDict) {
    append('<<\n')
    for (const [key, entry] of value.entries()) {
      append(key.toString() + ' ')
      pdfObjectParts(entry, base, parts)
      append('\n')
    }
    append('>>')
  } else if (value instanceof PDFArray) {
    append('[')
    for (const entry of value.asArray()) {
      pdfObjectParts(entry, base, parts)
      append(' ')
    }
    append(']')
  } else if (value instanceof PDFStream) {
    const bytes = value.getContents()
    const dictionary = value.dict.clone()
    dictionary.set(PDFName.of('Length'), PDFNumber.of(bytes.length))
    pdfObjectParts(dictionary, base, parts)
    append('\nstream\n')
    parts.push(bytes)
    append('\nendstream')
  } else {
    const bytes = new Uint8Array(value.sizeInBytes())
    const used = value.copyBytesInto(bytes, 0)
    parts.push(bytes.subarray(0, used))
  }
}

async function writeReference(file: FileHandle, index: number, entry: string) {
  const { bytesWritten } = await file.write(entry, index * referenceWidth, 'ascii')
  if (bytesWritten !== referenceWidth) throw new Error('The merged PDF reference table could not be written')
}

async function copySource(bytes: Uint8Array) {
  if (!isDocumentPdf(bytes)) throw new WfError('validation.document_bulk', 'The batch contains an invalid PDF')
  try {
    const input = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true })
    const destination = PDFContext.create()
    const group = destination.nextRef()
    const copier = PDFObjectCopier.for(input.context, destination)
    const pages = input.getPages().map(page => {
      const target = copier.copy(page.ref)
      const copied = destination.lookup(target)
      if (!(copied instanceof PDFPageLeaf)) throw new Error('The copied object was not a PDF page')
      copied.setParent(group)
      return target.objectNumber
    })
    if (!pages.length) throw new WfError('validation.document_bulk', 'The batch contains an empty PDF')
    return { pages, objects: destination.enumerateIndirectObjects(), count: destination.nextRef().objectNumber - 1 }
  } catch (error) {
    if (error instanceof WfError) throw error
    throw new WfError('validation.document_bulk', 'The batch contains a PDF that cannot be merged')
  }
}

export async function* mergePdfDocuments(sources: AsyncIterable<Uint8Array>, signal: AbortSignal): AsyncGenerator<Uint8Array> {
  signal.throwIfAborted()
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-merge-pdf-'))
  try {
    const references = await open(join(directory, 'xref'), 'w+', 0o600)
    try {
      let offset = header.length
      let nextObject = 3
      let pageCount = 0
      const groups: number[] = []
      async function object(number: number, contents: readonly Uint8Array[]) {
        signal.throwIfAborted()
        const start = Buffer.from(`${number} 0 obj\n`, 'ascii')
        const bytes = Buffer.concat([start, ...contents, objectEnd])
        if (offset + bytes.length > maxReferenceOffset) throw new WfError('validation.document_bulk', 'The merged PDF is too large')
        await writeReference(references, number, `${String(offset).padStart(10, '0')} 00000 n \n`)
        offset += bytes.length
        return bytes
      }
      yield header
      for await (const source of sources) {
        signal.throwIfAborted()
        if (groups.length >= sourceLimit) throw new WfError('validation.document_bulk', 'Choose at most 1,000 PDFs')
        const { pages, objects, count } = await copySource(source)
        const base = nextObject - 1
        const children = pages.map(page => `${base + page} 0 R`).join(' ')
        groups.push(nextObject)
        pageCount += pages.length
        yield await object(nextObject, [Buffer.from(`<< /Type /Pages /Parent 2 0 R /Count ${pages.length} /Kids [${children}] >>`, 'ascii')])
        let expected = 2
        for (const [ref, value] of objects) {
          for (; expected < ref.objectNumber; expected++) await writeReference(references, base + expected, freeReference)
          const parts: Uint8Array[] = []
          pdfObjectParts(value, base, parts)
          yield await object(base + ref.objectNumber, parts)
          expected = ref.objectNumber + 1
        }
        for (; expected <= count; expected++) await writeReference(references, base + expected, freeReference)
        nextObject += count
      }
      if (groups.length === 0) throw new WfError('validation.document_bulk', 'Choose at least one PDF')
      yield await object(1, [Buffer.from('<< /Type /Catalog /Pages 2 0 R >>', 'ascii')])
      yield await object(2, [Buffer.from(`<< /Type /Pages /Count ${pageCount} /Kids [${groups.map(group => `${group} 0 R`).join(' ')}] >>`, 'ascii')])
      await writeReference(references, 0, '0000000000 65535 f \n')
      yield Buffer.from(`xref\n0 ${nextObject}\n`, 'ascii')
      const tableSize = nextObject * referenceWidth
      for (let position = 0; position < tableSize;) {
        signal.throwIfAborted()
        const size = Math.min(referenceReadSize, tableSize - position)
        const { bytesRead, buffer } = await references.read(Buffer.alloc(size), 0, size, position)
        if (bytesRead === 0) throw new Error('The merged PDF reference table is incomplete')
        position += bytesRead
        yield buffer.subarray(0, bytesRead)
      }
      yield Buffer.from(`trailer\n<< /Size ${nextObject} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`, 'ascii')
    } finally { await references.close() }
  } finally { await rm(directory, { force: true, recursive: true }) }
}
