import { createHash } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import { createLocalStorage } from '../files/local-driver.js'
import { loadDocumentAssets } from './print-assets.js'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64')

function fixture(bytes: Buffer) {
  const file = { fileId: 'fil_' + '1'.repeat(26), name: 'fixture.png', size: bytes.length,
    storageKey: 'fixture', adapter: 'local', sha256: createHash('sha256').update(bytes).digest('hex') }
  const driver = { ...createLocalStorage('/tmp'), head: vi.fn(async () => ({ size: bytes.length })),
    get: vi.fn(async () => new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); controller.close() } })) }
  return { file, storage: { name: 'local', driver }, signal: new AbortController().signal }
}

test('skips invalid or oversized PNG previews and checks the stored attachment hash', async () => {
  const wide = Buffer.from(png)
  wide.writeUInt32BE(8_000_001, 16)
  const large = fixture(wide)
  const malformed = fixture(Buffer.from('Not PNG content'))
  expect(await loadDocumentAssets([large.file], large.storage, large.signal)).toEqual({ paths: new Map(), assets: {} })
  expect(await loadDocumentAssets([malformed.file], malformed.storage, malformed.signal)).toEqual({ paths: new Map(), assets: {} })
  const changed = fixture(png)
  await expect(loadDocumentAssets([{ ...changed.file, sha256: '0'.repeat(64) }], changed.storage, changed.signal)).rejects.toThrow('confirmed file')
})

test('limits the number of preview reads in publication order', async () => {
  const { file, storage, signal } = fixture(png)
  const files = Array.from({ length: 34 }, (_, index) => ({ ...file, fileId: 'fil_' + String(index).padStart(26, '0') }))
  const { paths, assets } = await loadDocumentAssets(files, storage, signal)
  expect(storage.driver.get).toHaveBeenCalledTimes(32)
  expect([...paths.keys()]).toEqual(files.slice(0, 32).map(item => item.fileId))
  expect(Object.keys(assets)).toHaveLength(32)
})
