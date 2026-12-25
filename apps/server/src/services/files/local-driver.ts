import { constants } from 'node:fs'
import type { ReadStream } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, open, realpath, rename, unlink } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import type { StorageDriver } from '@wrongform/kernel'

const storageKey = /^t\/[A-Za-z0-9_-]+\/[0-9]{4}\/(0[1-9]|1[0-2])\/(?:fil|upl)_[0-9A-HJKMNP-TV-Z]{26}$/u
const noFollow = constants.O_NOFOLLOW ?? 0
const createExclusive = constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | noFollow

function errorCode(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
}

async function optionalFile(path: string) {
  try {
    const info = await lstat(path)
    if (!info.isFile()) throw new Error('Invalid stored file')
    return info
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error
  }
}

async function ensureDirectory(path: string, create: boolean) {
  if (create) try {
    await mkdir(path, { mode: 0o700 })
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') throw error
  }
  if (!(await lstat(path)).isDirectory()) throw new Error('Invalid storage directory')
}

async function syncDirectory(path: string) {
  if (process.platform === 'win32') return
  const directory = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | noFollow)
  try { await directory.sync() } finally { await directory.close() }
}

async function writeStream(file: FileHandle, body: ReadableStream<Uint8Array>, offset: number, expectedBytes?: number) {
  const reader = body.getReader()
  let position = offset
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      if (expectedBytes !== undefined && position - offset + chunk.value.byteLength > expectedBytes) {
        throw new Error('The stream exceeds the expected file size')
      }
      let consumed = 0
      while (consumed < chunk.value.byteLength) {
        const { bytesWritten } = await file.write(chunk.value, consumed, chunk.value.byteLength - consumed, position)
        if (bytesWritten <= 0) throw new Error('Could not write the file stream')
        consumed += bytesWritten
        position += bytesWritten
      }
    }
    if (expectedBytes !== undefined && position - offset !== expectedBytes) throw new Error('The stream does not match the expected file size')
  } catch (error) {
    void reader.cancel(error).catch(() => {})
    throw error
  } finally { reader.releaseLock() }
}

// Node ends the process when an open file handle is garbage collected, so an unread stream must not hold one.
function readFileStream(path: string, range: Parameters<StorageDriver['get']>[1]) {
  let source: ReadStream | undefined
  let reader: AsyncIterator<unknown> | undefined
  let cancelled = false
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!reader) {
        const file = await open(path, constants.O_RDONLY | noFollow)
        if (cancelled) { await file.close(); return }
        source = file.createReadStream(range)
        reader = source[Symbol.asyncIterator]()
      }
      const chunk = await reader.next()
      if (cancelled) return
      if (chunk.done) { controller.close(); return }
      const value: unknown = chunk.value
      if (!(value instanceof Uint8Array)) throw new Error('Invalid stored file stream')
      controller.enqueue(value)
    },
    cancel() {
      cancelled = true
      source?.destroy()
    },
  }, { highWaterMark: 0 })
}

export function createLocalStorage(rootDirectory: string) {
  if (!isAbsolute(rootDirectory) || rootDirectory.includes('\0')) throw new Error('Expected an absolute storage directory')
  const root = resolve(rootDirectory)

  async function filePath(key: string, create = false) {
    if (!storageKey.test(key)) throw new Error('Invalid storage key')
    if (create) await mkdir(root, { mode: 0o700, recursive: true })
    let candidate = await realpath(root)
    const segments = key.split('/')
    const filename = segments.pop()!
    for (const segment of segments) {
      candidate = join(candidate, segment)
      await ensureDirectory(candidate, create)
    }
    return join(candidate, filename)
  }

  const driver = {
    async put(key, body, { size }) {
      if (!Number.isSafeInteger(size) || size < 0) throw new Error('Invalid expected file size')
      const path = await filePath(key, true)
      await optionalFile(path)
      const temporary = path + '.' + randomUUID() + '.partial'
      const file = await open(temporary, createExclusive, 0o600)
      try {
        try {
          await writeStream(file, body, 0, size)
          await file.sync()
        } finally { await file.close() }
        await rename(temporary, path)
        await syncDirectory(dirname(path))
      } finally {
        await unlink(temporary).catch(error => { if (errorCode(error) !== 'ENOENT') throw error })
      }
    },
    async append(key, body, offset) {
      if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid acknowledged upload offset')
      const path = await filePath(key, offset === 0).catch(error => {
        if (errorCode(error) === 'ENOENT') throw new Error('Stored file is shorter than the acknowledged offset')
        throw error
      })
      const existing = await optionalFile(path)
      if ((!existing && offset !== 0) || (existing && existing.size < offset)) {
        throw new Error('Stored file is shorter than the acknowledged offset')
      }
      const file = await open(path, existing ? constants.O_WRONLY | noFollow : createExclusive, 0o600)
      let removeNew = false
      try {
        const current = await file.stat()
        if (!current.isFile() || current.size < offset) throw new Error('Stored file is shorter than the acknowledged offset')
        try {
          await file.truncate(offset)
          await writeStream(file, body, offset)
          await file.sync()
          if (!existing) await syncDirectory(dirname(path))
        } catch (error) {
          if (!existing) {
            removeNew = true
          } else {
            await file.truncate(offset)
            await file.sync()
          }
          throw error
        }
      } finally {
        await file.close()
        if (removeNew) await unlink(path).catch(error => { if (errorCode(error) !== 'ENOENT') throw error })
      }
    },
    async get(key, range?: Parameters<StorageDriver['get']>[1]) {
      const path = await filePath(key)
      if (!await optionalFile(path)) throw new Error('Stored file was not found')
      const file = await open(path, constants.O_RDONLY | noFollow)
      try {
        const info = await file.stat()
        if (!info.isFile()) throw new Error('Invalid stored file')
        const { size } = info
        if (range && (!Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end)
          || range.start < 0 || range.end < range.start || range.end >= size)) throw new Error('Invalid file range')
      } finally { await file.close() }
      return readFileStream(path, range)
    },
    async head(key) {
      try {
        const info = await optionalFile(await filePath(key))
        return info ? { size: info.size } : null
      } catch (error) {
        if (errorCode(error) === 'ENOENT') return null
        throw error
      }
    },
    async delete(key) {
      try {
        const path = await filePath(key)
        if (await optionalFile(path)) {
          await unlink(path)
          await syncDirectory(dirname(path))
        }
      } catch (error) {
        if (errorCode(error) !== 'ENOENT') throw error
      }
    },
  } satisfies StorageDriver
  return driver
}
