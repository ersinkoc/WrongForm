import { newId } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { storeCanonicalFile } from './canonical-file.js'
import { decryptFileStream, encryptedFileSize, encryptFileStream } from './encrypted-stream.js'
import { createProtectedFileContent } from './protected-file-content.js'

const blockSize = 64 * 1024
const key = Buffer.alloc(32, 7)
const address = { tenantId: newId('tnt'), fileId: newId('fil'), keyVersion: 1 }

const source = (...chunks: readonly Uint8Array[]) => new ReadableStream<Uint8Array>({
  start(controller) {
    for (const chunk of chunks) controller.enqueue(chunk)
    controller.close()
  },
})
const collect = async (body: ReadableStream<Uint8Array>) => Buffer.from(await new Response(body).arrayBuffer())

test.each([0, 1, blockSize - 1, blockSize, blockSize + 1, 2 * blockSize])('streams and authenticates a %i byte file', async size => {
  const plain = Buffer.alloc(size, 41)
  const scope = { ...address, size }
  const encode = () => collect(encryptFileStream(source(plain.subarray(0, 8305), new Uint8Array(), plain.subarray(8305)), key, scope))
  const data = await encode()
  expect(data).toHaveLength(encryptedFileSize(size))
  expect(await encode()).not.toEqual(data)
  const decoded = decryptFileStream(source(data.subarray(0, 2), data.subarray(2, 20), data.subarray(20)), key, scope)
  expect(await collect(decoded)).toEqual(plain)
})

test('rejects tampering, reassignment, reordering and incomplete objects', async () => {
  const size = blockSize * 2
  const scope = { ...address, size }
  const plain = Buffer.concat([Buffer.alloc(blockSize, 11), Buffer.alloc(blockSize, 12)])
  const bytes = await collect(encryptFileStream(source(plain), key, scope))
  const header = encryptedFileSize(0) - 16
  const frame = blockSize + 16
  const swapped = Buffer.concat([bytes.subarray(0, header), bytes.subarray(header + frame), bytes.subarray(header, header + frame)])
  const changed = Buffer.from(bytes)
  changed.fill(0, header, header + 16)
  const invalid = { code: 'encryption.invalid_file_ciphertext' }
  for (const input of [swapped, changed, bytes.subarray(1), bytes.subarray(0, -1), Buffer.concat([bytes, Buffer.of(0)])]) {
    await expect(collect(decryptFileStream(source(input), key, scope))).rejects.toMatchObject(invalid)
  }
  for (const altered of [{ fileId: newId('fil') }, { tenantId: newId('tnt') }, { keyVersion: 2 }, { size: size - 1 }]) {
    const reader = decryptFileStream(source(bytes), key, { ...scope, ...altered }).getReader()
    await expect(reader.read()).rejects.toMatchObject(invalid)
  }
  const rightSize = { ...scope, size: 2 }
  for (const length of [1, 3]) {
    await expect(collect(encryptFileStream(source(Buffer.alloc(length)), key, rightSize)))
      .rejects.toMatchObject({ code: 'encryption.invalid_file_size' })
  }
})

test('does not read ahead of the requested block and cancels the source on early close', async () => {
  const cancel = vi.fn()
  const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => controller.enqueue(Buffer.alloc(blockSize)))
  const input = new ReadableStream<Uint8Array>({ pull, cancel }, { highWaterMark: 0 })
  const reader = encryptFileStream(input, key, { ...address, size: blockSize * 5 }).getReader()
  expect(await reader.read()).toMatchObject({ done: false })
  expect(pull).not.toHaveBeenCalled()
  expect((await reader.read()).value).toHaveLength(blockSize + 16)
  expect(pull).toHaveBeenCalledTimes(1)
  await reader.cancel()
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(input.locked).toBe(false)
})

test('cancels streams on synchronous encode, save, and decrypt setup failures', async () => {
  const storageKey = `t/${address.tenantId}/2026/12/${address.fileId}`
  const tx = { query: async () => [] }
  const noopDriver = {
    put: async () => {}, get: async () => new ReadableStream<Uint8Array>(), head: async () => null, delete: async () => {},
  }
  const encodeCancel = vi.fn()
  await expect(storeCanonicalFile(noopDriver, { storageKey, size: 5, mime: 'text/plain' },
    new ReadableStream<Uint8Array>({ cancel: encodeCancel }),
    { size: 5, mime: 'application/octet-stream', encode: () => { throw new Error('encode failed') } })).rejects.toThrow('encode failed')
  expect(encodeCancel).toHaveBeenCalledOnce()

  const openCancel = vi.fn()
  const badProtection = createProtectedFileContent({
    current: async () => ({ key: new Uint8Array(16), version: 1 }),
    forVersion: async () => ({ key: new Uint8Array(16), version: 1 }),
  })
  await expect(badProtection.open(tx, {
    ...noopDriver, get: async () => new ReadableStream<Uint8Array>({ cancel: openCancel }),
  }, address.tenantId, { storageKey, size: 10, fileId: address.fileId, contentKeyVersion: 1 })).rejects.toThrow()
  expect(openCancel).toHaveBeenCalledOnce()

  const saveCancel = vi.fn()
  const goodProtection = createProtectedFileContent({
    current: async () => ({ key: new Uint8Array(32).fill(1), version: 1 }),
    forVersion: async () => ({ key: new Uint8Array(32).fill(1), version: 1 }),
  })
  await expect(goodProtection.save(tx, noopDriver, address.tenantId, {
    storageKey, size: -1, fileId: address.fileId, mime: 'text/plain',
  }, new ReadableStream<Uint8Array>({ cancel: saveCancel }))).rejects.toThrow()
  expect(saveCancel).toHaveBeenCalledOnce()
})
