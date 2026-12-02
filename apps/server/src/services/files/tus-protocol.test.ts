import { expect, test } from 'vitest'
import { maxUploadChunk, maxUploadSize, parseTusCreation, parseTusPatch, requireTusVersion, tusCapabilities } from './tus-protocol.js'

function metadata(entries: Readonly<Record<string, string>>): string {
  return Object.entries(entries).map(([key, value]) => `${key} ${Buffer.from(value).toString('base64')}`).join(',')
}

const sample = { fieldKey: 'receipt', name: 'Fatura – örnek.PDF', mime: 'application/pdf', size: '20' }
function creation(value: string = metadata(sample), length = '20') {
  return new Headers({ 'Upload-Metadata': value, 'Upload-Length': length })
}

function patch(offset: string, type = 'application/offset+octet-stream', length = '1024') {
  return new Headers({ 'Upload-Offset': offset, 'Content-Type': type, 'Content-Length': length })
}

test('reads unicode upload metadata and binds a repeat path to the leaf field', () => {
  expect(parseTusCreation(creation())).toEqual({ length: 20, fieldKey: 'receipt', name: sample.name, mime: 'application/pdf', path: ['receipt'] })
  const nested = creation(metadata({ ...sample, path: '["expenses",3,"receipt"]', ignored: 'metadata' }))
  expect(parseTusCreation(nested).path).toEqual(['expenses', 3, 'receipt'])
  const emptyMime = creation(`${metadata({ fieldKey: 'receipt', name: 'notes.csv' })},mime`)
  expect(parseTusCreation(emptyMime).mime).toBe('')
})

test.each([
  metadata({ ...sample, name: '../receipt.pdf' }),
  metadata({ ...sample, name: 'receipt\r\n.pdf' }),
  metadata({ ...sample, path: '["expenses",3,"other"]' }),
  metadata({ ...sample, path: '["expenses","3","receipt"]' }),
  metadata({ ...sample, path: '["expenses",-1,"receipt"]' }),
  metadata({ ...sample, mime: '<type>' }),
  metadata({ ...sample, size: '21' }),
  metadata({ ...sample, ignored: 'a'.repeat(4096) }),
  metadata(sample) + ',name ZHVw',
  metadata(sample) + ',ignored /w==',
  metadata(sample) + ',ignored Y!==',
])('rejects invalid metadata without using its bytes in response details %#', header => {
  expect(() => parseTusCreation(creation(header))).toThrow(expect.objectContaining({ status: 400 }))
})

test('honors advertised file and patch size boundaries and rejects malformed offsets', () => {
  const plain = metadata({ fieldKey: sample.fieldKey, name: sample.name })
  expect(parseTusCreation(creation(plain, String(maxUploadSize))).length).toBe(2 ** 31)
  expect(() => parseTusCreation(creation(plain, String(maxUploadSize + 1)))).toThrow(expect.objectContaining({ status: 413 }))
  expect(() => parseTusCreation(creation(plain, '1e3'))).toThrow(expect.objectContaining({ status: 400 }))
  expect(() => parseTusCreation(new Headers())).toThrow(expect.objectContaining({ status: 400 }))
  expect(parseTusPatch(patch('00020', 'Application/Offset+Octet-Stream', String(maxUploadChunk)))).toEqual({ offset: 20, contentLength: 8 * 1024 ** 2 })
  expect(() => parseTusPatch(patch('-1'))).toThrow(expect.objectContaining({ status: 400 }))
  expect(() => parseTusPatch(patch('15, 16'))).toThrow(expect.objectContaining({ status: 400 }))
  expect(() => parseTusPatch(patch('0', 'application/json'))).toThrow(expect.objectContaining({ status: 415 }))
  expect(() => parseTusPatch(patch('0', 'application/offset+octet-stream', String(maxUploadChunk + 1)))).toThrow(expect.objectContaining({ status: 413 }))
})

test('advertises only the supported tus version and uses 412 for negotiation failure', () => {
  const headers = tusCapabilities()
  expect(headers.get('Tus-Version')).toBe('1.0.0')
  expect(headers.get('Tus-Extension')).toBe('creation,creation-with-upload,termination,expiration')
  expect(headers.get('Tus-Max-Size')).toBe(String(maxUploadSize))
  expect(headers.has('Tus-Resumable')).toBe(false)
  expect(() => requireTusVersion(new Headers({ 'Tus-Resumable': '1.0.0' }))).not.toThrow()
  expect(() => requireTusVersion(new Headers({ 'Tus-Resumable': '1.1.0' }))).toThrow(expect.objectContaining({ status: 412 }))
  expect(() => requireTusVersion(new Headers())).toThrow(expect.objectContaining({ status: 412 }))
})
