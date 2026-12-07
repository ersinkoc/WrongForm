export const maxImagePixels = 8_000_000
export const printImageMimes = ['image/png', 'image/jpeg', 'image/webp'] as const
type PrintImageMime = typeof printImageMimes[number]

export const printImageExtensions = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' } as const satisfies Record<PrintImageMime, string>

interface Dimensions { readonly width: number; readonly height: number }

function pngSize(data: Buffer): Dimensions | undefined {
  if (data.length < 45 || data.readUInt32BE(0) !== 0x89504e47 || data.readUInt32BE(4) !== 0x0d0a1a0a
    || data.readUInt32BE(8) !== 13 || data.toString('latin1', 12, 16) !== 'IHDR') return
  let hasImageData = false
  for (let offset = 33; offset + 12 <= data.length;) {
    const length = data.readUInt32BE(offset)
    const type = data.toString('latin1', offset + 4, offset + 8)
    offset += 12 + length
    if (offset > data.length || type === 'acTL') return
    if (type === 'IDAT') hasImageData = true
    if (type === 'IEND') {
      if (hasImageData && length === 0 && offset === data.length) return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) }
      return
    }
  }
}

function jpegSize(data: Buffer): Dimensions | undefined {
  if (data.length < 6 || data.readUInt16BE(0) !== 0xffd8 || data.readUInt16BE(data.length - 2) !== 0xffd9) return
  let dimensions: Dimensions | undefined
  for (let offset = 2; offset + 4 <= data.length;) {
    if (data[offset] !== 0xff) return
    while (data[offset] === 0xff) offset++
    const marker = data[offset++]
    if (marker === undefined || marker < 0xc0 || (marker >= 0xd0 && marker <= 0xd9) || offset + 2 > data.length) return
    const length = data.readUInt16BE(offset)
    if (length < 2 || offset + length > data.length - 2) return
    if (marker === 0xda) return length >= 8 ? dimensions : undefined
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (dimensions || marker > 0xc2 || length < 11 || data[offset + 2] !== 8) return
      const components = data.readUInt8(offset + 7)
      if (components < 1 || components > 4 || length !== 8 + 3 * components) return
      dimensions = { width: data.readUInt16BE(offset + 5), height: data.readUInt16BE(offset + 3) }
    }
    offset += length
  }
}

function webpFrameSize(data: Buffer, type: 'VP8 ' | 'VP8L', start: number, length: number): Dimensions | undefined {
  if (type === 'VP8L') {
    if (length <= 5 || data[start] !== 0x2f) return
    const bits = data.readUInt32LE(start + 1)
    if (bits >>> 29) return
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) }
  }
  if (length <= 10 || (data.readUInt8(start) & 1) !== 0 || data.readUIntBE(start + 3, 3) !== 0x9d012a) return
  return { width: data.readUInt16LE(start + 6) & 0x3fff, height: data.readUInt16LE(start + 8) & 0x3fff }
}

function webpSize(data: Buffer): Dimensions | undefined {
  if (data.length < 20 || data.toString('latin1', 0, 4) !== 'RIFF' || data.toString('latin1', 8, 12) !== 'WEBP'
    || data.readUInt32LE(4) !== data.length - 8) return
  let canvas: Dimensions | undefined
  let frame: Dimensions | undefined
  for (let offset = 12; offset < data.length;) {
    if (offset + 8 > data.length) return
    const type = data.toString('latin1', offset, offset + 4)
    const length = data.readUInt32LE(offset + 4)
    const start = offset + 8
    const end = start + length + (length % 2)
    if (end > data.length || (length % 2 && data[end - 1] !== 0) || type === 'ANIM' || type === 'ANMF') return
    if (type === 'VP8X') {
      if (offset !== 12 || length !== 10 || (data.readUInt8(start) & 0x02) !== 0) return
      canvas = { width: 1 + data.readUIntLE(start + 4, 3), height: 1 + data.readUIntLE(start + 7, 3) }
    }
    if (type === 'VP8 ' || type === 'VP8L') {
      if (frame) return
      frame = webpFrameSize(data, type, start, length)
      if (!frame) return
    }
    offset = end
  }
  if (frame && (!canvas || (canvas.width === frame.width && canvas.height === frame.height))) return frame
}

const dimensionsFor = { 'image/png': pngSize, 'image/jpeg': jpegSize, 'image/webp': webpSize }

export function printImagePixels(mime: PrintImageMime, bytes: Uint8Array): number {
  const size = dimensionsFor[mime](Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
  return size ? size.width * size.height : 0
}
