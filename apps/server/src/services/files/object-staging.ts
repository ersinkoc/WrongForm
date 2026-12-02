import type { StorageDriver } from '@wrongform/kernel'
import { maxUploadChunk, maxUploadSize } from './tus-protocol.js'

const stagingKey = /\/upl_[0-9A-HJKMNP-TV-Z]{26}$/u
const partNumber = /^\d{10}$/u
type Range = NonNullable<Parameters<StorageDriver['get']>[1]>
type Listing = NonNullable<StorageDriver['list']>
type ResumableObjectStorage = StorageDriver & Required<Pick<StorageDriver, 'append' | 'list'>>

function stagingPrefix(key: string) {
  return stagingKey.test(key) ? `${key}/parts/` : undefined
}

function offsetOf(prefix: string, key: string) {
  const suffix = key.slice(prefix.length)
  if (!key.startsWith(prefix) || !partNumber.test(suffix)) throw new Error('Invalid upload part key')
  return Number(suffix)
}

async function bufferPart(body: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let length = 0
  for await (const chunk of body) {
    if (!chunk.byteLength) continue
    length += chunk.byteLength
    if (length > maxUploadChunk) throw new Error('Upload part exceeds its limit')
    chunks.push(chunk)
  }
  if (chunks.length === 1) return chunks[0]!
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

async function* parts(list: Listing, prefix: string) {
  let expected = 0
  for await (const { key, size } of list(prefix)) {
    const offset = offsetOf(prefix, key)
    if (offset !== expected) throw new Error('Upload parts are not contiguous')
    if (!Number.isSafeInteger(size) || size <= 0 || size > maxUploadChunk || offset + size > maxUploadSize) {
      throw new Error('Invalid upload part size')
    }
    expected += size
    yield { key, size, offset }
  }
}

async function* readParts(driver: StorageDriver, list: Listing, prefix: string, range?: Range): AsyncGenerator<Uint8Array> {
  let found = false
  for await (const { key, size, offset } of parts(list, prefix)) {
    const last = offset + size - 1
    const start = range ? Math.max(0, range.start - offset) : 0
    if (start >= size) continue
    found = true
    const end = range ? Math.min(last, range.end) - offset : size - 1
    const whole = start === 0 && end === size - 1
    const stream = await driver.get(key, whole ? undefined : { start, end })
    const length = end - start + 1
    let read = 0
    for await (const chunk of stream) {
      read += chunk.byteLength
      if (read > length) throw new Error('Stored upload part exceeds its range')
      yield chunk
    }
    if (read !== length) throw new Error('Stored upload part was incomplete')
    if (range && last >= range.end) return
  }
  if (range || !found) throw new Error('The requested upload bytes are unavailable')
}

async function removeParts(driver: StorageDriver, list: Listing, prefix: string) {
  let previous: string | undefined
  for (;;) {
    const keys: string[] = []
    for await (const { key } of list(prefix)) {
      offsetOf(prefix, key)
      keys.push(key)
      if (keys.length === 100) break
    }
    if (!keys.length) return
    const current = keys.join('\0')
    if (current === previous) throw new Error('Upload parts are still listed after removal')
    for (const key of keys) await driver.delete(key)
    previous = current
  }
}

export function createObjectStagingStorage(driver: StorageDriver, list: Listing): ResumableObjectStorage {
  return {
    put: driver.put.bind(driver),
    list,
    ...(driver.presignGet && { presignGet: driver.presignGet.bind(driver) }),
    async append(key, body, offset) {
      const prefix = stagingPrefix(key)
      if (!prefix || !Number.isSafeInteger(offset) || offset < 0 || offset > maxUploadSize) throw new Error('Invalid staging offset')
      const bytes = await bufferPart(body)
      if (offset + bytes.byteLength > maxUploadSize) throw new Error('Upload part exceeds its limit')
      if (!bytes.byteLength) return
      const part = `${prefix}${String(offset).padStart(10, '0')}`
      const content = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes)
          controller.close()
        },
      })
      await driver.put(part, content, { size: bytes.byteLength, mime: 'application/octet-stream' })
    },
    async get(key, range) {
      const prefix = stagingPrefix(key)
      if (!prefix) return driver.get(key, range)
      if (range && (!Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) || range.start < 0
        || range.end < range.start || range.end >= maxUploadSize)) throw new Error('Invalid upload range')
      const chunks = readParts(driver, list, prefix, range)
      return new ReadableStream<Uint8Array>({
        async pull(controller) {
          const chunk = await chunks.next()
          if (chunk.done) controller.close()
          else controller.enqueue(chunk.value)
        },
        async cancel() {
          await chunks.return(undefined)
        },
      })
    },
    async head(key) {
      const prefix = stagingPrefix(key)
      if (!prefix) return driver.head(key)
      let size = 0
      for await (const part of parts(list, prefix)) size += part.size
      return size ? { size } : null
    },
    async delete(key) {
      const prefix = stagingPrefix(key)
      if (prefix) await removeParts(driver, list, prefix)
      else await driver.delete(key)
    },
  }
}
