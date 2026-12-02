import { readStoredRange, UploadMediaMismatch, type StoredFileSource } from './sniff.js'

interface ImageEdit {
  readonly start: number
  readonly end: number
  readonly replacement?: Uint8Array
}

interface SanitizedImage {
  readonly size: number
  stream(): ReadableStream<Uint8Array>
}

const blockSize = 64 * 1024
const maxEdits = 16_384
const decoder = new TextDecoder()
const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const pngMetadata = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt'])

class FileWindow {
  readonly size: number
  private blockStart = -1
  private block: Uint8Array = new Uint8Array(0)

  constructor(private readonly source: StoredFileSource) {
    this.size = source.size
  }

  async from(offset: number): Promise<Uint8Array> {
    if (offset >= this.size) return new Uint8Array(0)
    const start = offset - (offset % blockSize)
    if (start !== this.blockStart) {
      this.block = await readStoredRange(this.source, start, Math.min(blockSize, this.size - start))
      this.blockStart = start
    }
    return this.block.subarray(offset - start)
  }

  async header(offset: number, length: number): Promise<Uint8Array> {
    if (offset + length > this.size) throw new UploadMediaMismatch()
    const bytes = await this.from(offset)
    if (bytes.length >= length) return bytes.subarray(0, length)
    return readStoredRange(this.source, offset, length)
  }
}

function number32(bytes: Uint8Array, offset: number, littleEndian = false): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, littleEndian)
}

function remove(edits: ImageEdit[], start: number, end: number): void {
  const previous = edits.at(-1)
  if (previous?.end === start && previous.replacement === undefined) {
    edits[edits.length - 1] = { start: previous.start, end }
    return
  }
  if (edits.length >= maxEdits) throw new UploadMediaMismatch()
  edits.push({ start, end })
}

interface JpegMarker {
  readonly start: number
  readonly after: number
  readonly id: number
}

async function markerAt(file: FileWindow, start: number): Promise<JpegMarker> {
  if ((await file.from(start))[0] !== 0xff) throw new UploadMediaMismatch()
  let offset = start + 1
  while (offset < file.size) {
    const block = await file.from(offset)
    let index = 0
    while (block[index] === 0xff) index += 1
    const id = block[index]
    if (id !== undefined) return { start, after: offset + index + 1, id }
    offset += block.length
  }
  throw new UploadMediaMismatch()
}

async function markerAfterScan(file: FileWindow, offset: number): Promise<JpegMarker> {
  while (offset < file.size) {
    const block = await file.from(offset)
    const index = block.indexOf(0xff)
    if (index < 0) {
      offset += block.length
      continue
    }
    const marker = await markerAt(file, offset + index)
    const stuffedOrRestart = marker.id === 0 || (marker.id >= 0xd0 && marker.id <= 0xd7)
    if (!stuffedOrRestart) return marker
    offset = marker.after
  }
  throw new UploadMediaMismatch()
}

async function jpegEdits(file: FileWindow): Promise<ImageEdit[]> {
  const signature = await file.header(0, 2)
  if (signature[0] !== 0xff || signature[1] !== 0xd8) throw new UploadMediaMismatch()
  const edits: ImageEdit[] = []
  let offset = 2
  let inScan = false
  let hadScan = false
  while (offset < file.size) {
    const { start, after, id }: JpegMarker = inScan ? await markerAfterScan(file, offset) : await markerAt(file, offset)
    if (id === 0xd9 && hadScan && after === file.size) return edits
    if (id === 0 || (id >= 0xd0 && id <= 0xd9)) throw new UploadMediaMismatch()
    if (id === 1) {
      offset = after
      continue
    }
    const lengthBytes = await file.header(after, 2)
    const length = new DataView(lengthBytes.buffer, lengthBytes.byteOffset, lengthBytes.byteLength).getUint16(0)
    offset = after + length
    if (length < 2 || offset > file.size) throw new UploadMediaMismatch()
    if (id === 0xe1 || id === 0xed) remove(edits, start, offset)
    inScan = id === 0xda
    if (inScan) {
      if (length < 8) throw new UploadMediaMismatch()
      hadScan = true
    }
  }
  throw new UploadMediaMismatch()
}

async function pngEdits(file: FileWindow): Promise<ImageEdit[]> {
  const signature = await file.header(0, pngSignature.length)
  if (!pngSignature.every((byte, index) => byte === signature[index])) throw new UploadMediaMismatch()
  const edits: ImageEdit[] = []
  let offset = pngSignature.length
  let hadData = false
  while (offset < file.size) {
    const header = await file.header(offset, 8)
    const length = number32(header, 0)
    const next = offset + length + 12
    if (length > 0x7fff_ffff || next > file.size) throw new UploadMediaMismatch()
    const type = decoder.decode(header.subarray(4))
    const first = offset === pngSignature.length
    if (!/^[A-Za-z]{4}$/u.test(type) || (first !== (type === 'IHDR')) || (first && length !== 13)) throw new UploadMediaMismatch()
    if (type === 'IEND') {
      if (!hadData || length !== 0 || next !== file.size) throw new UploadMediaMismatch()
      return edits
    }
    if (type === 'IDAT') hadData = true
    if (pngMetadata.has(type)) remove(edits, offset, next)
    offset = next
  }
  throw new UploadMediaMismatch()
}

async function webpEdits(file: FileWindow): Promise<ImageEdit[]> {
  const header = await file.header(0, 12)
  if (decoder.decode(header.subarray(0, 4)) !== 'RIFF' || decoder.decode(header.subarray(8)) !== 'WEBP' || number32(header, 4, true) + 8 !== file.size) {
    throw new UploadMediaMismatch()
  }
  const edits: ImageEdit[] = []
  let offset = 12
  let imageData = false
  let removed = 0
  while (offset < file.size) {
    const chunk = await file.header(offset, 8)
    const type = decoder.decode(chunk.subarray(0, 4))
    const length = number32(chunk, 4, true)
    const padding = length % 2
    const next = offset + 8 + length + padding
    if (next > file.size || (padding > 0 && (await file.header(next - 1, 1))[0] !== 0)) throw new UploadMediaMismatch()
    if (type === 'VP8X') {
      if (offset !== 12 || length !== 10) throw new UploadMediaMismatch()
      const flags = (await file.header(offset + 8, 1))[0] ?? 0
      if ((flags & 0x0c) !== 0) {
        edits.push({ start: offset + 8, end: offset + 9, replacement: Uint8Array.of(flags & ~0x0c) })
      }
    }
    if (type === 'VP8 ' || type === 'VP8L' || type === 'ANMF') imageData = true
    if (type === 'EXIF' || type === 'XMP ') {
      remove(edits, offset, next)
      removed += next - offset
    }
    offset = next
  }
  if (!imageData) throw new UploadMediaMismatch()
  if (removed > 0) {
    if (edits.length >= maxEdits) throw new UploadMediaMismatch()
    const length = new Uint8Array(4)
    new DataView(length.buffer).setUint32(0, file.size - removed - 8, true)
    edits.unshift({ start: 4, end: 8, replacement: length })
  }
  return edits
}

async function* originalBytes(source: StoredFileSource, start: number, end: number): AsyncGenerator<Uint8Array> {
  for (let offset = start; offset < end; offset += blockSize) {
    yield await readStoredRange(source, offset, Math.min(blockSize, end - offset))
  }
}

async function* editedBytes(source: StoredFileSource, edits: readonly ImageEdit[]): AsyncGenerator<Uint8Array> {
  let offset = 0
  for (const edit of edits) {
    yield* originalBytes(source, offset, edit.start)
    if (edit.replacement !== undefined) yield edit.replacement
    offset = edit.end
  }
  yield* originalBytes(source, offset, source.size)
}

function editedStream(source: StoredFileSource, edits: readonly ImageEdit[]): ReadableStream<Uint8Array> {
  const chunks = editedBytes(source, edits)
  return new ReadableStream({
    async pull(controller) {
      const chunk = await chunks.next()
      if (chunk.done) controller.close()
      else controller.enqueue(chunk.value)
    },
    async cancel() { await chunks.return(undefined) },
  })
}

export async function stripImageMetadata(source: StoredFileSource, mime: string): Promise<SanitizedImage | null> {
  const file = new FileWindow(source)
  let edits: ImageEdit[]
  switch (mime) {
    case 'image/jpeg': edits = await jpegEdits(file); break
    case 'image/png': edits = await pngEdits(file); break
    case 'image/webp': edits = await webpEdits(file); break
    default: return null
  }
  if (edits.length === 0) return null
  const size = edits.reduce((total, edit) => total - (edit.end - edit.start) + (edit.replacement?.length ?? 0), source.size)
  return { size, stream: () => editedStream(source, edits) }
}
