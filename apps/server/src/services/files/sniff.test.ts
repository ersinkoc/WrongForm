import { crc32 } from 'node:zlib'
import { expect, test } from 'vitest'
import { readPrivateDocumentUpload } from './document-source-upload.js'
import { readImageUpload } from './image-upload.js'
import { identifyUpload } from './sniff.js'

const bytes = (value: string) => Buffer.from(value, 'ascii')

function fromBytes(value: Uint8Array) {
  return {
    size: value.byteLength,
    read: async (start: number, length: number) => value.subarray(start, start + length)
  }
}

function bmff(majorBrand: string, ...compatibleBrands: string[]) {
  const box = bytes(`\0\0\0\0ftyp${majorBrand}\0\0\0\0${compatibleBrands.join('')}`)
  box.writeUInt32BE(box.length, 0)
  return box
}

function zip(...names: string[]) {
  const localRecords: Buffer[] = []
  const directoryRecords: Buffer[] = []
  let localOffset = 0
  for (const name of names) {
    const encoded = bytes(name)
    const body = bytes(name === 'word/document.xml' ? '<document/>' : '')
    const checksum = crc32(body)
    const local = Buffer.alloc(30 + encoded.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt32LE(checksum, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(body.length, 22)
    local.writeUInt16LE(encoded.length, 26)
    encoded.copy(local, 30)
    localRecords.push(local, body)
    const entry = Buffer.alloc(46 + encoded.length)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(20, 6)
    entry.writeUInt32LE(checksum, 16)
    entry.writeUInt32LE(body.length, 20)
    entry.writeUInt32LE(body.length, 24)
    entry.writeUInt16LE(encoded.length, 28)
    entry.writeUInt32LE(localOffset, 42)
    encoded.copy(entry, 46)
    directoryRecords.push(entry)
    localOffset += local.length + body.length
  }
  const directory = Buffer.concat(directoryRecords)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(names.length, 8)
  end.writeUInt16LE(names.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(localOffset, 16)
  return Buffer.concat([...localRecords, directory, end])
}

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0])
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const pdf = bytes('%PDF-1.6\n')
const svg = bytes('<?xml version="1.0"?>\n<!-- sample -->\n<svg xmlns="http://www.w3.org/2000/svg"/>')

const documents = {
  docx: ['word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  xlsx: ['xl/workbook.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  pptx: ['ppt/presentation.xml', 'application/vnd.openxmlformats-officedocument.presentationml.presentation']
} as const

test.each([
  ['jpeg', jpeg, 'image/jpeg'],
  ['png', png, 'image/png'],
  ['gif', bytes('GIF87a'), 'image/gif'],
  ['gif', bytes('GIF89a'), 'image/gif'],
  ['webp', bytes('RIFF\x04\0\0\0WEBPVP8X'), 'image/webp'],
  ['heic', bmff('mif1', 'heic'), 'image/heic'],
  ['heif', bmff('mif1', 'heix'), 'image/heic'],
  ['mp4', bmff('isom', 'mp41'), 'video/mp4'],
  ['pdf', pdf, 'application/pdf'],
  ['zip', zip(), 'application/zip'],
  ['zip', zip('foo.txt'), 'application/zip'],
  ['svg', svg, 'image/svg+xml']
])('identifies %s from the stored bytes', async (extension, value, mime) => {
  expect(await identifyUpload(fromBytes(value), { name: `upload.${extension}`, declaredMime: '' })).toBe(mime)
})

test.each(Object.entries(documents))('recognizes %s using the actual central directory', async (extension, [entry, mime]) => {
  const value = zip('[Content_Types].xml', entry)
  expect(await identifyUpload(fromBytes(value), { name: `example.${extension}`, declaredMime: 'application/octet-stream' })).toBe(mime)
  await expect(identifyUpload(fromBytes(zip(entry)), { name: `example.${extension}`, declaredMime: mime })).rejects.toThrow('File content does not match')
})

test('enforces MIME, extension and raster compatibility independently', async () => {
  await expect(identifyUpload(fromBytes(pdf), { name: 'invoice.JPG', declaredMime: 'application/pdf' })).rejects.toThrow('File content does not match')
  await expect(identifyUpload(fromBytes(png), { name: 'picture.png', declaredMime: 'image/jpeg' })).rejects.toThrow('File content does not match')
  await expect(identifyUpload(fromBytes(svg), { name: 'drawing.svg', declaredMime: 'image/svg+xml', imageOnly: true })).rejects.toThrow('File content does not match')
  await expect(identifyUpload(fromBytes(bytes('no signature')), { name: 'image', declaredMime: 'image/bmp', imageOnly: true })).rejects.toThrow('File content does not match')
  expect(await identifyUpload(fromBytes(jpeg), { name: 'picture.JpG', declaredMime: 'IMAGE/JPG', imageOnly: true })).toBe('image/jpeg')
  expect(await identifyUpload(fromBytes(zip()), { name: 'example.zip', declaredMime: 'application/x-zip-compressed' })).toBe('application/zip')
  await expect(identifyUpload(fromBytes(bmff('mif1', 'avif')), { name: 'avif.heic', declaredMime: '' })).rejects.toThrow('File content does not match')
  await expect(identifyUpload(fromBytes(bmff('mif1', 'avis', 'mp41')), { name: 'avif.mp4', declaredMime: '' })).rejects.toThrow('File content does not match')
  expect(await identifyUpload(fromBytes(bytes('name,age\n')), { name: 'notes.csv', declaredMime: 'text/csv' })).toBe('application/octet-stream')
})

function uploadRequest(name: string, mime: string, body: Buffer<ArrayBuffer>) {
  return new Request('https://forms.example.test/upload', { method: 'POST', body,
    headers: { 'x-wf-filename': encodeURIComponent(name), 'content-type': mime } })
}

test('requires a matching suffix on private PDF and DOCX uploads', async () => {
  const pdfOptions = { mime: 'application/pdf', maxBytes: 1024, label: 'PDF' } as const
  await expect(readPrivateDocumentUpload(uploadRequest('Başvuru.PDF', pdfOptions.mime, pdf), pdfOptions))
    .resolves.toMatchObject({ name: 'Başvuru.PDF', mime: pdfOptions.mime })
  for (const name of ['request', 'request.txt', 'request.jpg']) {
    await expect(readPrivateDocumentUpload(uploadRequest(name, pdfOptions.mime, pdf), pdfOptions))
      .rejects.toMatchObject({ code: 'validation.upload_type' })
  }
  const [entry, mime] = documents.docx
  const docxOptions = { mime, maxBytes: 1024, label: 'DOCX' } as const
  const document = zip('[Content_Types].xml', entry)
  await expect(readPrivateDocumentUpload(uploadRequest('request.DOCX', mime, document), docxOptions))
    .resolves.toMatchObject({ name: 'request.DOCX', mime })
  await expect(readPrivateDocumentUpload(uploadRequest('request.zip', mime, document), docxOptions))
    .rejects.toMatchObject({ code: 'validation.upload_type' })
})

test('requires a matching suffix on fixed-format private images', async () => {
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZsAAAAASUVORK5CYII=', 'base64')
  await expect(readImageUpload(uploadRequest('stamp.PNG', 'image/png', image)))
    .resolves.toMatchObject({ mime: 'image/png' })
  for (const name of ['stamp', 'stamp.txt', 'stamp.jpg']) {
    await expect(readImageUpload(uploadRequest(name, 'image/png', image))).rejects.toMatchObject({ code: 'validation.upload_type' })
  }
  await expect(identifyUpload(fromBytes(image), { name: 'stamp', declaredMime: 'image/png' })).resolves.toBe('image/png')
})

test('treats ambiguous or truncated archives as generic ZIP', async () => {
  const name = 'download.zip'
  expect(await identifyUpload(fromBytes(zip('[Content_Types].xml', documents.docx[0], documents.xlsx[0])), { name, declaredMime: '' })).toBe('application/zip')
  expect(await identifyUpload(fromBytes(zip('[Content_Types].xml', documents.docx[0]).subarray(0, -1)), { name, declaredMime: '' })).toBe('application/zip')
})

test('uses bounded reads for huge files and rejects incomplete storage reads', async () => {
  const size = 2 ** 31
  const requests: number[] = []
  const archive = bytes('PK\x03\x04')
  const source = {
    size,
    read: async (start: number, length: number) => {
      expect(start + length).toBeLessThanOrEqual(size)
      requests.push(length)
      const output = Buffer.alloc(length)
      if (start === 0) archive.copy(output)
      return output
    }
  }
  expect(await identifyUpload(source, { name: 'huge.zip', declaredMime: '' })).toBe('application/zip')
  expect(requests).toEqual([4096, 65_557])
  await expect(identifyUpload({ size: 2, read: async () => Uint8Array.of(0xff) }, { name: 'truncated', declaredMime: '' })).rejects.toThrow('Incomplete stored file range')
})
