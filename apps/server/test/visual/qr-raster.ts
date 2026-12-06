const formatWords = [0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976]
const unmask = [
  (x: number, y: number) => (x + y) % 2 === 0,
  (_x: number, y: number) => y % 2 === 0,
  (x: number) => x % 3 === 0,
  (x: number, y: number) => (x + y) % 3 === 0,
  (x: number, y: number) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x: number, y: number) => x * y % 2 + x * y % 3 === 0,
  (x: number, y: number) => (x * y % 2 + x * y % 3) % 2 === 0,
  (x: number, y: number) => ((x + y) % 2 + x * y % 3) % 2 === 0,
]

// The synthetic verification URL uses a version 3-L symbol with one data block.
// Sample the raster directly and decode its known byte-mode layout without error correction.
export function readVerificationQrRaster(pgm: Buffer, dpi: number) {
  const header = /^P5\n(\d+) (\d+)\n255\n/u.exec(pgm.subarray(0, 64).toString('ascii'))
  if (!header) throw new Error('Expected an 8-bit PGM raster')
  const width = Number(header[1])
  const height = Number(header[2])
  const image = pgm.subarray(header[0].length)
  if (image.length !== width * height) throw new Error('Incomplete PGM raster')
  const dark = (x: number, y: number) => (image[y * width + x] ?? 255) < 128
  let left = width, top = height, right = -1, bottom = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!dark(x, y)) continue
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  }
  if (right < left || bottom < top) throw new Error('Missing QR symbol in the cropped footer')
  const size = 29
  const sideX = right - left + 1
  const sideY = bottom - top + 1
  const moduleAt = (x: number, y: number) => Number(dark(
    left + Math.floor((x + 0.5) * sideX / size), top + Math.floor((y + 0.5) * sideY / size),
  ))
  let format = 0
  for (let i = 0; i < 15; i++) format |= (i < 8 ? moduleAt(size - 1 - i, 8) : moduleAt(8, size - 15 + i)) << i
  const mask = unmask[formatWords.indexOf(format)]
  if (!mask) throw new Error('Unknown QR format in the printed symbol')
  const bits: number[] = []
  let upward = true
  const reserved = (x: number, y: number) => (x <= 8 && (y <= 8 || y >= 21)) || (x >= 21 && y <= 8)
    || x === 6 || y === 6 || (x >= 20 && x <= 24 && y >= 20 && y <= 24)
  for (let column = size - 1; column > 0; column -= 2) {
    if (column === 6) column--
    for (let row = 0; row < size; row++) {
      const y = upward ? size - row - 1 : row
      for (const x of [column, column - 1]) {
        if (!reserved(x, y)) bits.push(moduleAt(x, y) ^ Number(mask(x, y)))
      }
    }
    upward = !upward
  }
  const read = (offset: number, count: number) => bits.slice(offset, offset + count).reduce((word, bit) => word * 2 + bit, 0)
  const length = read(4, 8)
  if (read(0, 4) !== 4 || length < 1 || length > 53) throw new Error('Expected a version 3 byte-mode payload')
  const data = Uint8Array.from({ length }, (_, index) => read(12 + index * 8, 8))
  return { url: new TextDecoder().decode(data), widthMm: sideX * 25.4 / dpi, heightMm: sideY * 25.4 / dpi }
}
