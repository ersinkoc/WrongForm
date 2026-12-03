import type { ExportDeflate } from '@wrongform/plugin-sdk'
import { writeBytes } from './table.js'

export interface ZipEntry {
  readonly name: string
  readonly body: AsyncIterable<Uint8Array>
}

interface FileRecord {
  readonly name: Uint8Array
  readonly offset: bigint
  method: number
  crc: number
  size: bigint
  compressedSize: bigint
}

const zip64Version = 45
const descriptorAndUtf8 = 0x0808
const dosDate1980 = 0x21
const max16 = 0xffff
const max32 = 0xffffffff
const wide32 = BigInt(max32)
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  return crc >>> 0
})

function localHeader(file: FileRecord): Uint8Array {
  const bytes = new Uint8Array(30 + file.name.length + 20)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 0x04034b50, true)
  view.setUint16(4, zip64Version, true)
  view.setUint16(6, descriptorAndUtf8, true)
  view.setUint16(8, file.method, true)
  view.setUint16(12, dosDate1980, true)
  view.setUint32(18, max32, true)
  view.setUint32(22, max32, true)
  view.setUint16(26, file.name.length, true)
  view.setUint16(28, 20, true)
  bytes.set(file.name, 30)
  const extra = 30 + file.name.length
  view.setUint16(extra, 1, true)
  view.setUint16(extra + 2, 16, true)
  return bytes
}

function dataDescriptor(file: FileRecord): Uint8Array {
  const bytes = new Uint8Array(24)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 0x08074b50, true)
  view.setUint32(4, file.crc, true)
  view.setBigUint64(8, file.compressedSize, true)
  view.setBigUint64(16, file.size, true)
  return bytes
}

function field32(value: bigint): number {
  return value >= wide32 ? max32 : Number(value)
}

function directoryRecord(file: FileRecord): Uint8Array {
  const wideValues = [file.size, file.compressedSize, file.offset].filter(value => value >= wide32)
  const extraLength = wideValues.length > 0 ? 4 + 8 * wideValues.length : 0
  const bytes = new Uint8Array(46 + file.name.length + extraLength)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 0x02014b50, true)
  view.setUint16(4, zip64Version, true)
  view.setUint16(6, zip64Version, true)
  view.setUint16(8, descriptorAndUtf8, true)
  view.setUint16(10, file.method, true)
  view.setUint16(14, dosDate1980, true)
  view.setUint32(16, file.crc, true)
  view.setUint32(20, field32(file.compressedSize), true)
  view.setUint32(24, field32(file.size), true)
  view.setUint16(28, file.name.length, true)
  view.setUint16(30, extraLength, true)
  view.setUint32(42, field32(file.offset), true)
  bytes.set(file.name, 46)
  if (extraLength > 0) {
    const extra = 46 + file.name.length
    view.setUint16(extra, 1, true)
    view.setUint16(extra + 2, extraLength - 4, true)
    wideValues.forEach((value, index) => view.setBigUint64(extra + 4 + index * 8, value, true))
  }
  return bytes
}

function archiveEnd(directoryOffset: bigint, directorySize: bigint, files: number): Uint8Array {
  const needsZip64 = files >= max16 || directoryOffset >= wide32 || directorySize >= wide32
  const end = needsZip64 ? 56 + 20 : 0
  const bytes = new Uint8Array(end + 22)
  const view = new DataView(bytes.buffer)
  if (needsZip64) {
    view.setUint32(0, 0x06064b50, true)
    view.setBigUint64(4, 44n, true)
    view.setUint16(12, zip64Version, true)
    view.setUint16(14, zip64Version, true)
    view.setBigUint64(24, BigInt(files), true)
    view.setBigUint64(32, BigInt(files), true)
    view.setBigUint64(40, directorySize, true)
    view.setBigUint64(48, directoryOffset, true)

    const locator = 56
    view.setUint32(locator, 0x07064b50, true)
    view.setBigUint64(locator + 8, directoryOffset + directorySize, true)
    view.setUint32(locator + 16, 1, true)
  }
  view.setUint32(end, 0x06054b50, true)
  view.setUint16(end + 8, Math.min(files, max16), true)
  view.setUint16(end + 10, Math.min(files, max16), true)
  view.setUint32(end + 12, field32(directorySize), true)
  view.setUint32(end + 16, field32(directoryOffset), true)
  return bytes
}

async function* checksummed(
  file: FileRecord, first: Uint8Array, input: AsyncIterator<Uint8Array>,
): AsyncGenerator<Uint8Array> {
  let crc = max32
  let next: IteratorResult<Uint8Array> = { done: false, value: first }
  while (!next.done) {
    const bytes = next.value
    for (const byte of bytes) crc = (crc >>> 8) ^ (crcTable[(crc ^ byte) & 0xff] ?? 0)
    file.size += BigInt(bytes.byteLength)
    yield bytes
    next = await input.next()
  }
  file.crc = (crc ^ max32) >>> 0
}

async function* fileChunks(file: FileRecord, body: AsyncIterable<Uint8Array>, deflateRaw: ExportDeflate): AsyncGenerator<Uint8Array> {
  const input = body[Symbol.asyncIterator]()
  try {
    let first = await input.next()
    while (!first.done && first.value.byteLength === 0) first = await input.next()
    file.method = first.done ? 0 : 8
    yield localHeader(file)
    if (!first.done) {
      for await (const chunk of deflateRaw(checksummed(file, first.value, input))) {
        file.compressedSize += BigInt(chunk.byteLength)
        yield chunk
      }
    }
    yield dataDescriptor(file)
  } finally {
    await input.return?.().catch(() => {})
  }
}

async function* chunks(entries: AsyncIterable<ZipEntry>, deflateRaw: ExportDeflate): AsyncGenerator<Uint8Array> {
  const encoder = new TextEncoder()
  const names = new Set<string>()
  const directory: Uint8Array[] = []
  let offset = 0n
  for await (const entry of entries) {
    const name = encoder.encode(entry.name)
    if (name.length > max16 || /[\\:\0]/u.test(entry.name) || entry.name.split('/').some(part => !part || part === '.' || part === '..')) {
      throw new TypeError('Invalid ZIP entry name')
    }
    if (names.has(entry.name)) throw new TypeError('Repeated ZIP entry name')
    names.add(entry.name)
    const file: FileRecord = { name, offset, method: 0, crc: 0, size: 0n, compressedSize: 0n }
    for await (const chunk of fileChunks(file, entry.body, deflateRaw)) {
      yield chunk
      offset += BigInt(chunk.byteLength)
    }
    directory.push(directoryRecord(file))
  }
  const directoryOffset = offset
  for (const record of directory) {
    yield record
    offset += BigInt(record.byteLength)
  }
  yield archiveEnd(directoryOffset, offset - directoryOffset, directory.length)
}

export function writeZip(entries: AsyncIterable<ZipEntry>, out: WritableStream<Uint8Array>, deflateRaw: ExportDeflate): Promise<void> {
  return writeBytes(out, chunks(entries, deflateRaw))
}
