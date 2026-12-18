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
  const [serial, , issuer, validity, , publicKey] = fields.slice(offset)
  if (serial?.tag !== 0x02 || issuer?.tag !== 0x30 || publicKey?.tag !== 0x30) throw new Error('Invalid X.509 signing identity')
  return { serial: serial.encoded, issuer: issuer.encoded, validity, publicKey: publicKey.encoded }
}

export function readAsn1Time(element: Element | undefined, profile: 'certificate' | 'timestamp') {
  const text = new TextDecoder().decode(element?.value)
  const utc = profile === 'certificate' && element?.tag === 0x17 ? /^(\d{2})(\d{10})Z$/u.exec(text) : null
  const generalized = profile === 'certificate' ? /^(\d{4})(\d{10})Z$/u : /^(\d{4})(\d{10})(?:\.(\d{0,8}[1-9]))?Z$/u
  const precise = element?.tag === 0x18 ? generalized.exec(text) : null
  if (!utc && !precise) throw new Error('Invalid ASN.1 time')
  const year = utc ? (Number(utc[1]) < 50 ? '20' : '19') + utc[1] : precise?.[1]
  const calendar = (utc ?? precise)?.[2] ?? ''
  const stem = `${year}-${calendar.slice(0, 2)}-${calendar.slice(2, 4)}T${calendar.slice(4, 6)}:${calendar.slice(6, 8)}:${calendar.slice(8, 10)}`
  const date = new Date(stem + '.' + (precise?.[3] ?? '').padEnd(3, '0').slice(0, 3) + 'Z')
  if (!Number.isFinite(date.getTime()) || !date.toISOString().startsWith(stem + '.')) throw new Error('Invalid ASN.1 time')
  return date.getTime()
}

export function readCertificateValidity(validity: Element | undefined) {
  if (validity?.tag !== 0x30) throw new Error('Invalid X.509 certificate validity')
  const [startTime, endTime, unexpected] = children(validity.value, 3)
  if (unexpected) throw new Error('Invalid X.509 certificate validity')
  const start = readAsn1Time(startTime, 'certificate')
  const end = readAsn1Time(endTime, 'certificate')
  if (start > end) throw new Error('Invalid X.509 certificate validity')
  return { start, end }
}
