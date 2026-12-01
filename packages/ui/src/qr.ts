export interface QrMatrix {
  readonly size: number
  /** Row-major modules, with 1 for dark and 0 for light. Add a quiet zone when drawing. */
  readonly modules: Uint8Array
}

// ISO/IEC 18004 Model 2, level L: total codewords, correction codewords per block, block count.
const blockLayouts = [
  [26, 7, 1], [44, 10, 1], [70, 15, 1], [100, 20, 1], [134, 26, 1],
  [172, 18, 2], [196, 20, 2], [242, 24, 2], [292, 30, 2], [346, 18, 4],
  [404, 20, 4], [466, 24, 4], [532, 26, 4], [581, 30, 4], [655, 22, 6],
  [733, 24, 6], [815, 28, 6], [901, 30, 6], [991, 28, 7], [1085, 28, 8],
  [1156, 28, 8], [1258, 28, 9], [1364, 30, 9], [1474, 30, 10], [1588, 26, 12],
  [1706, 28, 12], [1828, 30, 12], [1921, 30, 13], [2051, 30, 14], [2185, 30, 15],
  [2323, 30, 16], [2465, 30, 17], [2611, 30, 18], [2761, 30, 19], [2876, 30, 19],
  [3034, 30, 20], [3196, 30, 21], [3362, 30, 22], [3532, 30, 24], [3706, 30, 25],
] as const

function encodeBytes(bytes: Uint8Array, countBits: number, utf8: boolean, capacity: number): Uint8Array {
  const bits: number[] = []
  function append(value: number, width: number) {
    for (let shift = width - 1; shift >= 0; shift--) bits.push((value >>> shift) & 1)
  }
  if (utf8) {
    append(0b0111, 4) // ECI mode
    append(26, 8) // UTF-8
  }
  append(0b0100, 4) // Byte mode
  append(bytes.length, countBits)
  for (const byte of bytes) append(byte, 8)
  append(0, Math.min(4, capacity * 8 - bits.length))

  const data = new Uint8Array(capacity)
  for (const [index, bit] of bits.entries()) {
    const byte = Math.floor(index / 8)
    data[byte] = (data[byte] ?? 0) | (bit << (7 - index % 8))
  }
  const paddingStart = Math.ceil(bits.length / 8)
  for (let i = paddingStart; i < capacity; i++) data[i] = (i - paddingStart) % 2 === 0 ? 0xec : 0x11
  return data
}

function multiplyField(a: number, b: number): number {
  let product = 0
  while (b !== 0) {
    if (b & 1) product ^= a
    a <<= 1
    if (a & 0x100) a ^= 0x11d
    b >>>= 1
  }
  return product
}

function generatorPolynomial(degree: number): number[] {
  let coefficients = [1]
  let root = 1
  for (let i = 0; i < degree; i++) {
    const next = [...coefficients, 0]
    for (const [index, coefficient] of coefficients.entries()) {
      next[index + 1] = (next[index + 1] ?? 0) ^ multiplyField(coefficient, root)
    }
    coefficients = next
    root = multiplyField(root, 2)
  }
  return coefficients
}

function errorCorrection(data: Uint8Array, generator: readonly number[]) {
  const remainder = new Uint8Array(data.length + generator.length - 1)
  remainder.set(data)
  for (let offset = 0; offset < data.length; offset++) {
    const factor = remainder[offset] ?? 0
    if (factor === 0) continue
    for (const [i, coefficient] of generator.entries()) {
      remainder[offset + i] = (remainder[offset + i] ?? 0) ^ multiplyField(factor, coefficient)
    }
  }
  return remainder.subarray(data.length)
}

function interleave(blocks: readonly Uint8Array[]): number[] {
  const result: number[] = []
  const columns = blocks.at(-1)?.length ?? 0
  for (let column = 0; column < columns; column++) {
    for (const block of blocks) {
      const codeword = block[column]
      if (codeword !== undefined) result.push(codeword)
    }
  }
  return result
}

function makeCodewords(data: Uint8Array, correctionSize: number, blockCount: number): number[] {
  const generator = generatorPolynomial(correctionSize)
  const blocks: Uint8Array[] = []
  const corrections: Uint8Array[] = []
  const shortLength = Math.floor(data.length / blockCount)
  const shortCount = blockCount - data.length % blockCount
  let offset = 0
  for (let block = 0; block < blockCount; block++) {
    const length = shortLength + Number(block >= shortCount)
    const part = data.subarray(offset, offset + length)
    blocks.push(part)
    corrections.push(errorCorrection(part, generator))
    offset += length
  }
  return [...interleave(blocks), ...interleave(corrections)]
}

type SetModule = (x: number, y: number, dark: boolean) => void

function bch(value: number, degree: number, divisor: number): number {
  const base = value << degree
  let remainder = base
  for (let i = 31 - Math.clz32(base); i >= degree; i--) {
    if ((remainder >>> i) & 1) remainder ^= divisor << (i - degree)
  }
  return base | remainder
}

function writeFormat(set: SetModule, size: number, mask: number): void {
  const bits = bch(0b01000 | mask, 10, 0x537) ^ 0x5412
  const dark = (i: number) => ((bits >>> i) & 1) !== 0
  for (let i = 0; i < 6; i++) set(8, i, dark(i))
  set(8, 7, dark(6))
  set(8, 8, dark(7))
  set(7, 8, dark(8))
  for (let i = 9; i < 15; i++) set(14 - i, 8, dark(i))
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, dark(i))
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, dark(i))
  set(8, size - 8, true)
}

function alignmentPositions(version: number, size: number): number[] {
  if (version === 1) return []
  const count = Math.floor(version / 7) + 2
  const step = version === 32 ? 26 : Math.floor((4 * version + 2 * count + 1) / (2 * count - 2)) * 2
  return Array.from({ length: count }, (_, index) => index === 0 ? 6 : size - 7 - (count - index - 1) * step)
}

function drawPatterns(set: SetModule, version: number, size: number): void {
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0)
    set(i, 6, i % 2 === 0)
  }

  function rings(x: number, y: number, radius: number, dark: (distance: number) => boolean) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        set(x + dx, y + dy, dark(Math.max(Math.abs(dx), Math.abs(dy))))
      }
    }
  }

  for (const [x, y] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) {
    rings(x, y, 4, distance => distance !== 2 && distance !== 4)
  }
  const positions = alignmentPositions(version, size)
  for (const x of positions) {
    for (const y of positions) {
      if ((x === 6 && (y === 6 || y === size - 7)) || (x === size - 7 && y === 6)) continue
      rings(x, y, 2, distance => distance !== 1)
    }
  }
  writeFormat(set, size, 0)
  if (version >= 7) {
    const bits = bch(version, 12, 0x1f25)
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + i % 3
      const b = Math.floor(i / 3)
      const dark = ((bits >>> i) & 1) !== 0
      set(a, b, dark)
      set(b, a, dark)
    }
  }
}

function placeCodewords(base: Uint8Array, reserved: Uint8Array, size: number, codewords: readonly number[]): void {
  let bit = 0
  let upward = true
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right--
    for (let row = 0; row < size; row++) {
      const y = upward ? size - row - 1 : row
      for (let column = right; column >= right - 1; column--) {
        const index = y * size + column
        if (reserved[index]) continue
        base[index] = ((codewords[Math.floor(bit / 8)] ?? 0) >>> (7 - bit % 8)) & 1
        bit++
      }
    }
    upward = !upward
  }
}

const dataMasks: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  x => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
  (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0,
  (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0,
]

function linePenalty(modules: Uint8Array, size: number, start: number, stride: number): number {
  let penalty = 0
  let run = 0
  let previous = -1
  let window = 0
  for (let i = 0; i < size; i++) {
    const current = modules[start + i * stride] ?? 0
    run = current === previous ? run + 1 : 1
    previous = current
    if (run >= 5) penalty += run === 5 ? 3 : 1
    window = ((window << 1) | current) & 0x7ff
    if (i >= 10 && (window === 0x05d || window === 0x5d0)) penalty += 40
  }
  return penalty
}

function maskPenalty(modules: Uint8Array, size: number): number {
  let penalty = 0
  for (let i = 0; i < size; i++) {
    penalty += linePenalty(modules, size, i * size, 1) + linePenalty(modules, size, i, size)
  }
  let dark = 0
  for (const [index, module] of modules.entries()) {
    dark += module
    if (index % size < size - 1 && module === modules[index + 1] &&
      module === modules[index + size] && module === modules[index + size + 1]) penalty += 3
  }
  return penalty + 10 * Math.floor(Math.abs(20 * dark - 10 * modules.length) / modules.length)
}

export function createQrMatrix(text: string): QrMatrix | undefined {
  if (text.length > 2_953) return undefined
  const bytes = new TextEncoder().encode(text)
  const utf8 = bytes.some(byte => byte > 127)
  for (const [index, [total, correctionSize, blockCount]] of blockLayouts.entries()) {
    const version = index + 1
    const countBits = version < 10 ? 8 : 16
    const capacity = total - correctionSize * blockCount
    if (bytes.length * 8 + countBits + (utf8 ? 16 : 4) > capacity * 8) continue
    const size = version * 4 + 17
    const base = new Uint8Array(size * size)
    const reserved = new Uint8Array(base.length)
    drawPatterns((x, y, dark) => {
      if (x < 0 || y < 0 || x >= size || y >= size) return
      const offset = y * size + x
      base[offset] = Number(dark)
      reserved[offset] = 1
    }, version, size)
    const data = encodeBytes(bytes, countBits, utf8, capacity)
    placeCodewords(base, reserved, size, makeCodewords(data, correctionSize, blockCount))

    let best = base
    let bestPenalty = Infinity
    for (const [id, masked] of dataMasks.entries()) {
      const candidate = base.slice()
      writeFormat((x, y, dark) => { candidate[y * size + x] = Number(dark) }, size, id)
      for (const [i, module] of base.entries()) {
        if (!reserved[i] && masked(i % size, Math.floor(i / size))) candidate[i] = module ^ 1
      }
      const penalty = maskPenalty(candidate, size)
      if (penalty < bestPenalty) {
        best = candidate
        bestPenalty = penalty
      }
    }
    return { size, modules: best }
  }
  return undefined
}
