import { crc32 } from 'node:zlib'
import { expect, test } from 'vitest'
import { stripImageMetadata } from './exif-strip.js'

// A 3x2 progressive JPEG and an Exif GPS IFD created with Pillow using synthetic coordinates.
const gpsJpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/4QCIRXhpZgAATU0AKgAAAAgAAYglAAQAAAABAAAAGgAAAAAABAABAAIAAAACTgAAAAACAAUAAAADAAAAUAADAAIAAAACRQAAAAAEAAUAAAADAAAAaAAAAAAAAAA0AAAAAQAAAB8AAAABAAAAAAAAAAEAAAANAAAAAQAAABgAAAABAAAAAAAAAAH/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wgARCAACAAMDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAVAQEBAAAAAAAAAAAAAAAAAAAEBf/aAAwDAQACEAMQAAABhikD/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oADAMBAAIAAwAAABAL/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPxB//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPxB//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxB//9k=', 'base64')
const cleanPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64')
const cleanWebp = Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAkAAAAdQqWZ0sv+BiOh/AAA=', 'base64')
const marker = (id: number) => Buffer.from([0xff, id])

function fromBytes(value: Uint8Array, reads?: number[]) {
  return {
    size: value.byteLength,
    read: async (start: number, length: number) => {
      reads?.push(length)
      return value.subarray(start, start + length)
    }
  }
}

function jpegSegment(id: number, content: Buffer): Buffer {
  const header = Buffer.concat([marker(id), Buffer.alloc(2)])
  header.writeUInt16BE(content.length + 2, 2)
  return Buffer.concat([header, content])
}

function pngChunk(type: string, value: Buffer): Buffer {
  const chunk = Buffer.alloc(value.length + 12)
  chunk.writeUInt32BE(value.length, 0)
  chunk.write(type, 4, 'ascii')
  value.copy(chunk, 8)
  chunk.writeUInt32BE(crc32(chunk.subarray(4, value.length + 8)), value.length + 8)
  return chunk
}

function webpChunk(type: string, value: Buffer): Buffer {
  const chunk = Buffer.alloc(8 + value.length + (value.length % 2))
  chunk.write(type, 0, 'ascii')
  chunk.writeUInt32LE(value.length, 4)
  value.copy(chunk, 8)
  return chunk
}

function webp(...chunks: Buffer[]): Buffer {
  const image = Buffer.concat([cleanWebp.subarray(0, 12), ...chunks])
  image.writeUInt32LE(image.length - 8, 4)
  return image
}

async function sanitized(value: Buffer, mime: string, reads?: number[]): Promise<Buffer | null> {
  const result = await stripImageMetadata(fromBytes(value, reads), mime)
  if (result === null) return null
  const bytes = Buffer.from(await new Response(result.stream()).arrayBuffer())
  expect(bytes.byteLength).toBe(result.size)
  return bytes
}

test('removes synthetic Exif GPS and pre- and inter-scan metadata from a progressive JPEG', async () => {
  const firstScan = gpsJpeg.indexOf(marker(0xda))
  const secondScan = gpsJpeg.indexOf(marker(0xda), firstScan + 2)
  const exifStart = gpsJpeg.indexOf(marker(0xe1))
  const exifEnd = exifStart + 2 + gpsJpeg.readUInt16BE(exifStart + 2)
  expect(gpsJpeg.subarray(exifStart + 4, exifStart + 10)).toEqual(Buffer.from('Exif\0\0'))
  expect(gpsJpeg.indexOf(Buffer.from([0x88, 0x25]))).toBeGreaterThan(exifStart)
  const fixture = Buffer.concat([
    gpsJpeg.subarray(0, firstScan), jpegSegment(0xed, Buffer.from('IPTC metadata')), gpsJpeg.subarray(firstScan, secondScan),
    jpegSegment(0xe1, Buffer.from('Inter-scan XMP')), gpsJpeg.subarray(secondScan)
  ])
  const clean = Buffer.concat([gpsJpeg.subarray(0, exifStart), gpsJpeg.subarray(exifEnd)])
  expect(await sanitized(fixture, 'image/jpeg')).toEqual(clean)
  expect(await sanitized(clean, 'image/jpeg')).toBeNull()
})

test('keeps marker stuffing and restarts across bounded JPEG reads', async () => {
  const start = Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0])
  const scan = Buffer.concat([Buffer.alloc(65_535 - start.length, 0x11), Buffer.from([0xff, 0, 0x12, 0xff, 0xd0, 0x13])])
  const kept = Buffer.concat([start, scan])
  const end = marker(0xd9)
  const fixture = Buffer.concat([kept, marker(0xff).subarray(0, 1), jpegSegment(0xe1, Buffer.from('metadata')), end])
  const reads: number[] = []
  expect(await sanitized(fixture, 'image/jpeg', reads)).toEqual(Buffer.concat([kept, end]))
  expect(Math.max(...reads)).toBeLessThanOrEqual(65_536)
})

test('removes all specified PNG metadata and retains data chunks and their CRCs byte for byte', async () => {
  const idat = cleanPng.indexOf('IDAT') - 4
  const end = cleanPng.indexOf('IEND') - 4
  const fixture = Buffer.concat([
    cleanPng.subarray(0, idat), pngChunk('eXIf', Buffer.from('camera')), pngChunk('tEXt', Buffer.from('keyword\0value')),
    cleanPng.subarray(idat, end), pngChunk('iTXt', Buffer.from('language\0\0\0\0\0text')),
    pngChunk('zTXt', Buffer.from('metadata')), cleanPng.subarray(end)
  ])
  expect(await sanitized(fixture, 'image/png')).toEqual(cleanPng)
  expect(await sanitized(cleanPng, 'image/png')).toBeNull()
})

test('removes padded WebP metadata and corrects RIFF length and only the relevant feature bits', async () => {
  const bitstream = cleanWebp.subarray(12)
  const features = Buffer.from([0x3c, 0, 0, 0, 2, 0, 0, 1, 0, 0])
  const fixture = webp(webpChunk('VP8X', features), bitstream, webpChunk('EXIF', Buffer.from('GPS')), webpChunk('XMP ', Buffer.from('IPTC')))
  features[0] = 0x30
  const clean = webp(webpChunk('VP8X', features), bitstream)
  expect(await sanitized(fixture, 'image/webp')).toEqual(clean)
  expect(await sanitized(cleanWebp, 'image/webp')).toBeNull()
})

test.each([
  ['image/jpeg', gpsJpeg], ['image/png', cleanPng], ['image/webp', cleanWebp]
] as const)('rejects truncated or appended %s containers', async (mime, value) => {
  await expect(sanitized(value.subarray(0, -1), mime)).rejects.toThrow('File content does not match')
  await expect(sanitized(Buffer.concat([value, Buffer.from('unexpected tail')]), mime)).rejects.toThrow('File content does not match')
})

test('leaves other formats to their existing private file handling', async () => {
  expect(await sanitized(Buffer.from('%PDF-1.6'), 'application/pdf')).toBeNull()
})
