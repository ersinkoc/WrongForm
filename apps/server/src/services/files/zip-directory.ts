import { readStoredRange } from './stored-range.js'
import type { StoredFileSource } from './stored-range.js'

const endRecordSize = 22
const maxZipTail = endRecordSize + 0xffff
const maxZipDirectory = 4 * 1024 * 1024
const maxZipEntries = 10_000
const zipEntrySize = 46
const decoder = new TextDecoder()

export interface ZipEntry {
  readonly name: string
  readonly localOffset: number
  readonly flags: number
  readonly method: number
  readonly checksum: number
  readonly compressedSize: number
  readonly uncompressedSize: number
}

export interface ZipDirectory {
  readonly start: number
  readonly entries: readonly ZipEntry[]
}

function view(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

interface ZipDirectoryLocation {
  readonly entries: number
  readonly offset: number
  readonly length: number
}

function zipDirectory(tail: Uint8Array, start: number): ZipDirectoryLocation | undefined {
  const data = view(tail)
  for (let index = tail.length - endRecordSize; index >= 0; index -= 1) {
    if (data.getUint32(index, true) !== 0x06054b50) continue
    if (index + endRecordSize + data.getUint16(index + 20, true) !== tail.byteLength) continue
    const entries = data.getUint16(index + 10, true)
    const length = data.getUint32(index + 12, true)
    const offset = data.getUint32(index + 16, true)
    if (data.getUint32(index + 4, true) !== 0 || data.getUint16(index + 8, true) !== entries) continue
    if (entries === 0 || entries > maxZipEntries || length > maxZipDirectory || length < entries * zipEntrySize) continue
    if (offset + length !== start + index) continue
    return { entries, offset, length }
  }
  return undefined
}

export async function readZipDirectory(source: StoredFileSource): Promise<ZipDirectory | undefined> {
  const tailStart = Math.max(0, source.size - maxZipTail)
  const tail = await readStoredRange(source, tailStart, source.size - tailStart)
  const location = zipDirectory(tail, tailStart)
  if (!location) return
  const { offset: start, length, entries: count } = location
  const directory = start >= tailStart ? tail.subarray(start - tailStart, start - tailStart + length)
    : await readStoredRange(source, start, length)
  const data = view(directory)
  const entries: ZipEntry[] = []
  let offset = 0
  for (let entry = 0; entry < count; entry++) {
    const nameStart = offset + zipEntrySize
    if (nameStart > directory.byteLength || data.getUint32(offset, true) !== 0x02014b50) return
    const nameEnd = nameStart + data.getUint16(offset + 28, true)
    const next = nameEnd + data.getUint16(offset + 30, true) + data.getUint16(offset + 32, true)
    if (next > directory.byteLength || data.getUint16(offset + 34, true) !== 0) return
    const localOffset = data.getUint32(offset + 42, true)
    if (localOffset >= start) return
    entries.push({
      name: decoder.decode(directory.subarray(nameStart, nameEnd)), localOffset,
      flags: data.getUint16(offset + 8, true), method: data.getUint16(offset + 10, true), checksum: data.getUint32(offset + 16, true),
      compressedSize: data.getUint32(offset + 20, true), uncompressedSize: data.getUint32(offset + 24, true),
    })
    offset = next
  }
  if (offset === directory.byteLength) return { start, entries }
}
