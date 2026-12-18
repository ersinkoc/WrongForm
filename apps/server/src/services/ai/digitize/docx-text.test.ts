import { crc32, deflateRawSync } from 'node:zlib'
import { expect, test } from 'vitest'
import { readPrivateDocumentUpload } from '../../files/document-source-upload.js'
import { readDigitizeDocxText } from './docx-text.js'

const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const strictWord = 'http://purl.oclc.org/ooxml/wordprocessingml/main'
const main = 'word/document.xml'

function docx(entries: readonly (readonly [string, string, boolean])[]) {
  const localRecords: Buffer[] = []
  const centralRecords: Buffer[] = []
  let offset = 0
  for (const [path, content, compressed] of entries) {
    const name = Buffer.from(path)
    const bytes = Buffer.from(content)
    const data = compressed ? deflateRawSync(bytes) : bytes
    const method = compressed ? 8 : 0
    const checksum = crc32(bytes)
    const local = Buffer.alloc(30 + name.length)
    local.writeUInt32LE(0x04034b50)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(checksum, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(bytes.length, 22)
    local.writeUInt16LE(name.length, 26)
    name.copy(local, 30)
    const central = Buffer.alloc(46 + name.length)
    central.writeUInt32LE(0x02014b50)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(method, 10)
    central.writeUInt32LE(checksum, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(bytes.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    name.copy(central, 46)
    localRecords.push(local, data)
    centralRecords.push(central)
    offset += local.length + data.length
  }
  const directory = Buffer.concat(centralRecords)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...localRecords, directory, end])
}

const types = ['[Content_Types].xml', '<Types/>', false] as const
const document = (body: string, ns = word) => `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${ns}"><w:body>${body}</w:body></w:document>`
const paragraph = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`

test('reads visible DOCX paragraphs and cells in document order without opening other parts', async () => {
  const body = paragraph('Başvuru &amp; kayıt')
    + '<w:p><w:r><w:t>Contact</w:t><w:tab/><w:t>Email address</w:t><w:br/><w:t>Phone</w:t></w:r></w:p>'
    + '<w:tbl><w:tr><w:tc>' + paragraph('Item') + '</w:tc><w:tc>' + paragraph('Count') + '</w:tc></w:tr></w:tbl>'
    + '<w:p><w:del><w:r><w:t>Old field</w:t></w:r></w:del><w:r><w:instrText>Field instruction</w:instrText></w:r></w:p>'
    + '<w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>Hidden label</w:t></w:r></w:p>'
    + paragraph('İmza')
  await expect(readDigitizeDocxText(docx([types, [main, document(body), true], ['word/header1.xml', 'Private header', false]])))
    .resolves.toEqual(['Başvuru & kayıt', 'Contact\tEmail address\nPhone', 'Item | Count', 'İmza'])
})

test('reads a stored Strict WML document and resolves its actual namespace', async () => {
  const body = paragraph('Name') + '<other:p xmlns:other="urn:metadata"><other:t>Metadata</other:t></other:p>'
  await expect(readDigitizeDocxText(docx([types, [main, document(body, strictWord), false]]))).resolves.toEqual(['Name'])
})

test('rejects a document type declaration in the main XML part', async () => {
  const xml = document(paragraph('Applicant name'))
  await expect(readDigitizeDocxText(docx([types, [main, xml, false]]))).resolves.toEqual(['Applicant name'])
  const withDeclaration = xml.replace('?>', '?><!DOCTYPE w:document>')
  await expect(readDigitizeDocxText(docx([types, [main, withDeclaration, false]])))
    .rejects.toMatchObject({ code: 'validation.digitize_source' })
})

test('rejects missing or duplicated main parts, invalid text, and blank or oversized documents', async () => {
  const valid = [main, document(paragraph('Applicant name')), true] as const
  for (const bytes of [
    docx([types]), docx([types, valid, valid]), docx([types, [main, '<document>', false]]),
    docx([types, [main, document(''), false]]),
    docx([types, [main, document(paragraph('x'.repeat(65_537))), true]]),
    docx([types, [main, document(paragraph('x'.repeat(2 * 1024 ** 2))), true]]),
  ]) await expect(readDigitizeDocxText(bytes)).rejects.toMatchObject({ code: 'validation.digitize_source' })
})

const uploadOptions = { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  maxBytes: 8 * 1024 ** 2, label: 'DOCX' } as const

function uploadDocx(bytes: Buffer<ArrayBuffer>) {
  const request = new Request('https://forms.example.test/docx', { method: 'POST', body: bytes,
    headers: { 'Content-Type': uploadOptions.mime, 'X-WF-Filename': 'form.docx' } })
  return readPrivateDocumentUpload(request, uploadOptions)
}

test('enforces the main XML size at upload as well as extraction', async () => {
  const body = paragraph('Name')
  const minimum = document(body + '<!-- -->')
  const text = document(body + '<!-- ' + ' '.repeat(2 * 1024 ** 2 - minimum.length) + '-->')
  const exact = docx([types, [main, text, false]])
  await expect(uploadDocx(exact)).resolves.toMatchObject({ name: 'form.docx' })
  await expect(readDigitizeDocxText(exact)).resolves.toEqual(['Name'])
  const above = docx([types, [main, text + ' ', false]])
  await expect(uploadDocx(above)).rejects.toMatchObject({ code: 'validation.upload_type' })
  await expect(readDigitizeDocxText(above)).rejects.toMatchObject({ code: 'validation.digitize_source' })
})

test('allows at most 10,000 ZIP directory entries at upload and extraction', async () => {
  const entries = Array.from({ length: 9998 }, (_, index) => [`word/media/page-${index}.txt`, '', false] as const)
  const valid = [types, [main, document(paragraph('Name')), false] as const, ...entries]
  const exact = docx(valid)
  await expect(uploadDocx(exact)).resolves.toMatchObject({ name: 'form.docx' })
  await expect(readDigitizeDocxText(exact)).resolves.toEqual(['Name'])
  const above = docx([...valid, ['word/extra.xml', '', false]])
  await expect(uploadDocx(above)).rejects.toMatchObject({ code: 'validation.upload_type' })
  await expect(readDigitizeDocxText(above)).rejects.toMatchObject({ code: 'validation.digitize_source' })
})
