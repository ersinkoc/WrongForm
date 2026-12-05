import { createHash } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import { createLocalStorage } from '../files/local-driver.js'
import { loadDocumentAssets } from './print-assets.js'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64')
const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAMDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAT/xAAbEAEBAAEFAAAAAAAAAAAAAAABAAIDBBIhcv/EABQBAQAAAAAAAAAAAAAAAAAAAAX/xAAZEQACAwEAAAAAAAAAAAAAAAAAAQMxMnH/2gAMAwEAAhEDEQA/AINwGOoAAcMHrySSYVAUm30//9k=', 'base64')
const progressiveJpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wgARCAACAAMDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAT/xAAUAQEAAAAAAAAAAAAAAAAAAAAE/9oADAMBAAIQAxAAAAGcMB//xAAVEAEBAAAAAAAAAAAAAAAAAAACMf/aAAgBAQABBQJX/8QAFhEAAwAAAAAAAAAAAAAAAAAAAAIx/9oACAEDAQE/AWp//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAGBAAAgMAAAAAAAAAAAAAAAAAAAEhgbH/2gAIAQEAAT8hhRYf/9oADAMBAAIAAwAAABD3/8QAFhEAAwAAAAAAAAAAAAAAAAAAADFx/9oACAEDAQE/EG0//8QAFhEAAwAAAAAAAAAAAAAAAAAAAAEx/9oACAECAQE/EFD/xAAYEAEAAwEAAAAAAAAAAAAAAAABABEhcf/aAAgBAQABPxAAAAX5xP/Z', 'base64')
const lossyWebp = Buffer.from('UklGRkYAAABXRUJQVlA4IDoAAADwAQCdASoDAAIAAUAmJagCdLoAArosJsAA/jM8upY17KdbipI1f6rxBSee//xhsuM89gvAgFWxNjQA', 'base64')
const losslessWebp = Buffer.from('UklGRiQAAABXRUJQVlA4TBcAAAAvAkAAAA9wDLLr/D+Vfv5jCS84iOh/BAA=', 'base64')
const extendedWebp = Buffer.from('UklGRmoAAABXRUJQVlA4WAoAAAAQAAAAAgAAAQAAQUxQSAcAAAAAZP//////AFZQOCA8AAAA8AEAnQEqAwACAAFAJiWoAnS6AAK6Vcx2AP2gZY1qWhCFa+KK/1du1me1//vUWfH2l2C680Z6faWGQAAA', 'base64')
const animatedWebp = Buffer.from('UklGRt4AAABXRUJQVlA4WAoAAAACAAAAAgAAAQAAQU5JTQYAAAAAAAAAAABBTk1GYgAAAAAAAAAAAAIAAAEAAGQAAAJWUDggSgAAAFABAJ0BKgMAAgABQCYlqAAEdAAA/uh2qVsalaQMv7rpFpvWc/u51dB+7r4NH72+X/+4P6Yf1Bgl//8NGw/KX9gv80bD8pWNAAAAQU5NRkgAAAAAAAAAAAACAAABAABkAAAAVlA4IDAAAAA0AQCdASoDAAIAAAAmJaAAA3AA/vKpf//5Bj/Br/MPol///S4P/+lwf/9Lg/9FwAA=', 'base64')

function fixture(bytes: Buffer, mime: 'image/png' | 'image/jpeg' | 'image/webp' = 'image/png') {
  const file = { fileId: 'fil_' + '1'.repeat(26), name: 'fixture.png', size: bytes.length,
    mime, storageKey: 'fixture', adapter: 'local', sha256: createHash('sha256').update(bytes).digest('hex') }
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

test.each([
  ['baseline JPEG', jpeg, 'image/jpeg', 'jpg'],
  ['progressive JPEG', progressiveJpeg, 'image/jpeg', 'jpg'],
  ['lossy WebP', lossyWebp, 'image/webp', 'webp'],
  ['lossless WebP', losslessWebp, 'image/webp', 'webp'],
  ['extended WebP with alpha', extendedWebp, 'image/webp', 'webp'],
] as const)('loads the verified bytes of %s using the canonical extension', async (_label, bytes, mime, extension) => {
  const { file, storage, signal } = fixture(bytes, mime)
  const path = `attachments/${file.fileId}.${extension}`
  expect(await loadDocumentAssets([file], storage, signal)).toEqual({ paths: new Map([[file.fileId, path]]),
    assets: { [path]: new Uint8Array(bytes) } })
})

test('omits animated images and JPEG or WebP data with incompatible format or dimensions', async () => {
  const wideJpeg = Buffer.from(jpeg)
  const frame = wideJpeg.indexOf(Buffer.from([0xff, 0xc0]))
  wideJpeg.writeUInt16BE(4096, frame + 5)
  wideJpeg.writeUInt16BE(4096, frame + 7)
  const wrongCanvas = Buffer.from(extendedWebp)
  wrongCanvas[24] = 3
  for (const [bytes, mime] of [[animatedWebp, 'image/webp'], [wrongCanvas, 'image/webp'], [wideJpeg, 'image/jpeg'],
    [png, 'image/webp'], [jpeg, 'image/webp'], [losslessWebp, 'image/jpeg'], [lossyWebp.subarray(0, -1), 'image/webp']] as const) {
    const { file, storage, signal } = fixture(bytes, mime)
    expect(await loadDocumentAssets([file], storage, signal)).toEqual({ paths: new Map(), assets: {} })
  }
})
