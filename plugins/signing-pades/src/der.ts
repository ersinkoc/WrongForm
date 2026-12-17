export function concatenate(parts: readonly Uint8Array[]) {
  const buffer = new Uint8Array(parts.reduce((size, part) => size + part.byteLength, 0))
  let offset = 0
  for (const part of parts) {
    buffer.set(part, offset)
    offset += part.byteLength
  }
  return buffer
}

function lengthBytes(length: number) {
  if (length < 128) return Uint8Array.of(length)
  const bytes = []
  for (let rest = length; rest > 0; rest = Math.floor(rest / 256)) bytes.unshift(rest % 256)
  return Uint8Array.of(0x80 | bytes.length, ...bytes)
}

export function der(tag: number, ...parts: readonly Uint8Array[]) {
  return concatenate([Uint8Array.of(tag), lengthBytes(parts.reduce((size, part) => size + part.byteLength, 0)), ...parts])
}

export function sequence(...parts: readonly Uint8Array[]) {
  return der(0x30, ...parts)
}

export function positiveInteger(value: Uint8Array) {
  let start = 0
  while (start + 1 < value.length && value[start] === 0) start++
  const magnitude = value.subarray(start)
  return der(0x02, ...((magnitude[0] ?? 0) >= 0x80 ? [Uint8Array.of(0)] : []), magnitude)
}

export function ordered(parts: readonly Uint8Array[]) {
  return parts.toSorted((left, right) => {
    for (let index = 0; index < Math.min(left.length, right.length); index++) {
      const difference = (left[index] ?? 0) - (right[index] ?? 0)
      if (difference) return difference
    }
    return left.length - right.length
  })
}

export function oid(dotted: string) {
  const [first = 0, second = 0, ...rest] = dotted.split('.').map(Number)
  const arcs = [first * 40 + second, ...rest].flatMap(value => {
    const bytes = [value % 128]
    for (let remaining = Math.floor(value / 128); remaining > 0; remaining = Math.floor(remaining / 128)) {
      bytes.unshift(0x80 | remaining % 128)
    }
    return bytes
  })
  return der(0x06, Uint8Array.from(arcs))
}

export interface Element {
  readonly tag: number
  readonly value: Uint8Array
  readonly encoded: Uint8Array
  readonly end: number
}

export function readElement(bytes: Uint8Array, offset: number): Element {
  const tag = bytes[offset]
  const length = bytes[offset + 1]
  if (tag === undefined || length === undefined || (tag & 0x1f) === 0x1f) throw new Error('Invalid DER')
  const trailing = length < 128 ? 0 : length & 0x7f
  const start = offset + 2 + trailing
  if (length === 0x80 || trailing > 3 || start > bytes.length || (trailing > 0 && bytes[offset + 2] === 0)) {
    throw new Error('Invalid DER length')
  }
  let size = trailing ? 0 : length
  for (let index = offset + 2; index < start; index++) size = 256 * size + (bytes[index] ?? 0)
  const end = start + size
  if (end > bytes.length || (trailing && size < 128)) throw new Error('Invalid DER length')
  return { tag, value: bytes.subarray(start, end), encoded: bytes.subarray(offset, end), end }
}

function children(bytes: Uint8Array, maximum: number) {
  const elements: Element[] = []
  for (let offset = 0; offset < bytes.length && elements.length < maximum;) {
    const element = readElement(bytes, offset)
    elements.push(element)
    offset = element.end
  }
  return elements
}

export function readCertificate(derBytes: Uint8Array) {
  const certificate = readElement(derBytes, 0)
  if (certificate.tag !== 0x30 || certificate.end !== derBytes.length) throw new Error('Expected one DER certificate')
  const [body, algorithm, signature, trailing] = children(certificate.value, 4)
  if (!body || body.tag !== 0x30 || algorithm?.tag !== 0x30 || signature?.tag !== 0x03 || trailing) {
    throw new Error('Invalid X.509 certificate')
  }
  const fields = children(body.value, 7)
  const offset = fields[0]?.tag === 0xa0 ? 1 : 0
  const [serial, , issuer, , , publicKey] = fields.slice(offset)
  if (serial?.tag !== 0x02 || issuer?.tag !== 0x30 || publicKey?.tag !== 0x30) throw new Error('Invalid X.509 signing identity')
  return { serial: serial.encoded, issuer: issuer.encoded, publicKey: publicKey.encoded }
}
