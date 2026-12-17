import { concatenate, der, oid, ordered, positiveInteger, readCertificate, readElement, sequence } from './der.js'
import type { Element } from './der.js'

const sha2 = [
  { hash: 'SHA-256', digest: '2.16.840.1.101.3.4.2.1', rsa: '1.2.840.113549.1.1.11', ec: '1.2.840.10045.4.3.2' },
  { hash: 'SHA-384', digest: '2.16.840.1.101.3.4.2.2', rsa: '1.2.840.113549.1.1.12', ec: '1.2.840.10045.4.3.3' },
  { hash: 'SHA-512', digest: '2.16.840.1.101.3.4.2.3', rsa: '1.2.840.113549.1.1.13', ec: '1.2.840.10045.4.3.4' },
] as const
const namedCurves = [
  { name: 'P-256', width: 32, id: '1.2.840.10045.3.1.7' },
  { name: 'P-384', width: 48, id: '1.3.132.0.34' },
  { name: 'P-521', width: 66, id: '1.3.132.0.35' },
] as const
const infoOid = '1.2.840.113549.1.9.16.1.4'
const rsaEncryption = '1.2.840.113549.1.1.1'
const maxReplyBytes = 24 * 1024
const timestampWindowMs = 5 * 60 * 1000
const one = Uint8Array.of(0x02, 0x01, 0x01)

export interface TimestampAuthority {
  readonly certificate: Uint8Array
  reply(request: Uint8Array, signal: AbortSignal): Promise<Uint8Array>
}

function invalid(field: string): never {
  throw new Error('Invalid timestamp ' + field)
}

function matches(left: Uint8Array | undefined, right: Uint8Array) {
  return left?.length === right.length && right.every((byte, index) => byte === left[index])
}

function identified(element: Element | undefined, name: string) {
  return matches(element?.encoded, oid(name))
}

function bytes(element: Element | undefined, tag: number) {
  if (element?.tag !== tag) return invalid('structure')
  return concatenate([element.value])
}

function only(encoded: Uint8Array) {
  const element = readElement(encoded, 0)
  if (element.end !== encoded.byteLength) return invalid('structure')
  return element
}

function fields(element: Element | undefined, tag: number, min: number, max = min) {
  if (element?.tag !== tag) return invalid('structure')
  const entries: Element[] = []
  for (let offset = 0; offset < element.value.length;) {
    if (entries.length === max) return invalid('structure')
    const entry = readElement(element.value, offset)
    entries.push(entry)
    offset = entry.end
  }
  if (entries.length < min) return invalid('structure')
  return entries
}

function requireNull(parameters: Element | undefined) {
  if (parameters && !matches(parameters.encoded, der(0x05))) return invalid('algorithm parameters')
}

function digestAlgorithm(element: Element | undefined) {
  const [algorithm, parameters] = fields(element, 0x30, 1, 2)
  requireNull(parameters)
  return sha2.find(item => identified(algorithm, item.digest)) ?? invalid('digest algorithm')
}

function readTime(element: Element | undefined, generalized = false) {
  const text = new TextDecoder().decode(element?.value)
  const utc = !generalized && element?.tag === 0x17 ? /^(\d{2})(\d{10})Z$/u.exec(text) : null
  const precise = element?.tag === 0x18 ? /^(\d{4})(\d{10})(?:\.(\d{0,8}[1-9]))?Z$/u.exec(text) : null
  if (!utc && !precise) return invalid('time')
  const year = utc ? (Number(utc[1]) < 50 ? '20' : '19') + utc[1] : precise?.[1]
  const calendar = (utc ?? precise)?.[2] ?? ''
  const stem = `${year}-${calendar.slice(0, 2)}-${calendar.slice(2, 4)}T${calendar.slice(4, 6)}:${calendar.slice(6, 8)}:${calendar.slice(8, 10)}`
  const date = new Date(stem + '.' + (precise?.[3] ?? '').padEnd(3, '0').slice(0, 3) + 'Z')
  if (!Number.isFinite(date.getTime()) || !date.toISOString().startsWith(stem + '.')) return invalid('time')
  return date.getTime()
}

function signingCertificate(certificate: Uint8Array) {
  const identity = readCertificate(certificate)
  const [body] = fields(only(certificate), 0x30, 3)
  const entries = fields(body, 0x30, 8, 10)
  if (!matches(bytes(entries[0], 0xa0), der(0x02, Uint8Array.of(2)))) return invalid('certificate version')
  const [, , , , validity, subject] = entries
  const [start, end] = fields(validity, 0x30, 2)
  const extensionContainer = entries.find(entry => entry.tag === 0xa3)
  const extensions = fields(only(bytes(extensionContainer, 0xa3)), 0x30, 1, 32)
  const purposes = extensions.filter(extension => identified(fields(extension, 0x30, 2, 3)[0], '2.5.29.37'))
  const [, critical, purposesValue] = fields(purposes[0], 0x30, 3)
  if (purposes.length !== 1 || !matches(critical?.encoded, der(0x01, Uint8Array.of(255))) ||
      !identified(fields(only(bytes(purposesValue, 0x04)), 0x30, 1)[0], '1.3.6.1.5.5.7.3.8')) {
    return invalid('certificate purpose')
  }
  if (!subject || subject.tag !== 0x30) return invalid('certificate subject')
  return { ...identity, start: readTime(start), end: readTime(end), subject: subject.encoded }
}

function timestampInfo(content: Element | undefined, imprint: Uint8Array, nonce: Uint8Array, requestTime: number,
  certificate: ReturnType<typeof signingCertificate>) {
  const [version, policy, messageImprint, serial, generatedAt, ...optional] = fields(content, 0x30, 5, 10)
  const [algorithm, hash] = fields(messageImprint, 0x30, 2)
  if (!matches(version?.encoded, one) || policy?.tag !== 0x06 || serial?.tag !== 0x02 ||
      digestAlgorithm(algorithm).hash !== 'SHA-256' || !matches(bytes(hash, 0x04), imprint)) return invalid('imprint')
  let index = 0
  if (optional[index]?.tag === 0x30) index++
  if (optional[index]?.tag === 0x01) index++
  if (!matches(optional[index++]?.encoded, nonce)) return invalid('nonce')
  if (optional[index]?.tag === 0xa0) {
    const name = only(bytes(optional[index++], 0xa0))
    if (!matches(bytes(name, 0xa4), certificate.subject)) return invalid('authority name')
  }
  if (optional.length !== index) return invalid('info extensions')
  const time = readTime(generatedAt, true)
  if (Math.abs(time - requestTime) > timestampWindowMs || time < certificate.start || time > certificate.end) {
    return invalid('time outside the request or certificate validity window')
  }
}

function certificateReference(reference: Element | undefined, certificate: ReturnType<typeof signingCertificate>) {
  const [list] = fields(reference, 0x30, 1, 2)
  const [first] = fields(list, 0x30, 1, 12)
  const entries = fields(first, 0x30, 1, 3)
  const algorithm = entries[0]?.tag === 0x30 ? digestAlgorithm(entries.shift()) : sha2[0]
  const [hash, issuer] = entries
  if (entries.length > 2) return invalid('certificate reference')
  if (issuer) {
    const [names, serial] = fields(issuer, 0x30, 2)
    if (!matches(serial?.encoded, certificate.serial) ||
        !fields(names, 0x30, 1, 16).some(name => name.tag === 0xa4 && matches(name.value, certificate.issuer))) {
      return invalid('certificate reference')
    }
  }
  return { hash: bytes(hash, 0x04), algorithm: algorithm.hash }
}

function readAttributes(attributes: Element | undefined, certificate: ReturnType<typeof signingCertificate>) {
  const entries = fields(attributes, 0xa0, 3, 24)
  const encodings = entries.map(entry => entry.encoded)
  if (!matches(attributes?.value, concatenate(ordered(encodings)))) return invalid('attribute order')
  const seen = new Set<string>()
  let contentType: Element | undefined
  let messageDigest: Element | undefined
  let signingCertificateV2: Element | undefined
  for (const entry of entries) {
    const [name, values] = fields(entry, 0x30, 2)
    if (name?.tag !== 0x06) return invalid('attribute name')
    const key = name.value.join('.')
    if (seen.has(key)) return invalid('duplicate attribute')
    seen.add(key)
    if (identified(name, '1.2.840.113549.1.9.3')) [contentType] = fields(values, 0x31, 1)
    if (identified(name, '1.2.840.113549.1.9.4')) [messageDigest] = fields(values, 0x31, 1)
    if (identified(name, '1.2.840.113549.1.9.16.2.47')) [signingCertificateV2] = fields(values, 0x31, 1)
  }
  if (!identified(contentType, infoOid)) return invalid('attribute content type')
  return { set: der(0x31, ...encodings), digest: bytes(messageDigest, 0x04), reference: certificateReference(signingCertificateV2, certificate) }
}

function ecdsaSignature(signature: Uint8Array, width: number) {
  const [r, s] = fields(only(signature), 0x30, 2)
  const output = new Uint8Array(2 * width)
  for (const [index, integer] of [r, s].entries()) {
    const encoded = bytes(integer, 0x02)
    if (!encoded.length || (encoded[0] ?? 0) >= 128 || !matches(integer?.encoded, positiveInteger(encoded))) return invalid('ECDSA signature')
    const magnitude = encoded.length > 1 && encoded[0] === 0 ? encoded.subarray(1) : encoded
    if (magnitude.length > width) return invalid('ECDSA signature')
    output.set(magnitude, (index + 1) * width - magnitude.length)
  }
  return output
}

async function verifySignature(algorithm: Element | undefined, digest: typeof sha2[number], publicKey: Uint8Array, signature: Uint8Array,
  attributes: Uint8Array) {
  const [identifier, parameters] = fields(algorithm, 0x30, 1, 2)
  const spki = concatenate([publicKey])
  if (identified(identifier, rsaEncryption) || identified(identifier, digest.rsa)) {
    requireNull(parameters)
    const key = await crypto.subtle.importKey('spki', spki, { name: 'RSASSA-PKCS1-v1_5', hash: digest.hash }, false, ['verify'])
    if ((key.algorithm as RsaHashedKeyAlgorithm).modulusLength < 2048) return invalid('RSA key length')
    return crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, concatenate([signature]), concatenate([attributes]))
  }
  if (!identified(identifier, digest.ec) || parameters) return invalid('signature algorithm')
  const [publicAlgorithm] = fields(only(publicKey), 0x30, 2)
  const [, curveId] = fields(publicAlgorithm, 0x30, 2)
  const curve = namedCurves.find(entry => identified(curveId, entry.id)) ?? invalid('ECDSA curve')
  const key = await crypto.subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: curve.name }, false, ['verify'])
  return crypto.subtle.verify({ name: 'ECDSA', hash: digest.hash }, key, ecdsaSignature(signature, curve.width), concatenate([attributes]))
}

async function verifyReply(reply: Uint8Array, pinned: Uint8Array, imprint: Uint8Array, nonce: Uint8Array, requestTime: number) {
  if (reply.byteLength > maxReplyBytes) return invalid('reply size')
  const [status, token] = fields(only(concatenate([reply])), 0x30, 1, 2)
  const [code] = fields(status, 0x30, 1, 2)
  if (!token || !(matches(code?.encoded, der(0x02, Uint8Array.of(0))) || matches(code?.encoded, one))) return invalid('reply status')
  const [type, envelope] = fields(token, 0x30, 2)
  if (!identified(type, '1.2.840.113549.1.7.2')) return invalid('token type')
  const [version, algorithms, content, certificates, signers] = fields(only(bytes(envelope, 0xa0)), 0x30, 5)
  if (!matches(version?.encoded, der(0x02, Uint8Array.of(3)))) return invalid('CMS version')
  const [contentType, encap] = fields(content, 0x30, 2)
  if (!identified(contentType, infoOid)) return invalid('encapsulated content type')
  const info = bytes(only(bytes(encap, 0xa0)), 0x04)
  const certificateSet = fields(certificates, 0xa0, 1, 12)
  for (const entry of certificateSet) readCertificate(entry.encoded)
  if (!certificateSet.some(entry => matches(entry.encoded, pinned))) return invalid('pinned signer certificate')
  const expected = signingCertificate(pinned)
  timestampInfo(only(info), imprint, nonce, requestTime, expected)
  const [signerVersion, signerId, digestId, attributes, algorithm, signature] = fields(fields(signers, 0x31, 1)[0], 0x30, 6)
  const [issuer, serial] = fields(signerId, 0x30, 2)
  if (!matches(signerVersion?.encoded, one) || !matches(issuer?.encoded, expected.issuer) || !matches(serial?.encoded, expected.serial)) {
    return invalid('signer identity')
  }
  const digest = digestAlgorithm(digestId)
  if (digestAlgorithm(fields(algorithms, 0x31, 1)[0]).hash !== digest.hash) return invalid('signer digest algorithm')
  const signed = readAttributes(attributes, expected)
  const [contentHash, certificateHash] = await Promise.all([
    crypto.subtle.digest(digest.hash, info),
    crypto.subtle.digest(signed.reference.algorithm, concatenate([pinned])),
  ])
  if (!matches(signed.digest, new Uint8Array(contentHash)) || !matches(signed.reference.hash, new Uint8Array(certificateHash))) {
    return invalid('signed digest')
  }
  if (!await verifySignature(algorithm, digest, expected.publicKey, bytes(signature, 0x04), signed.set)) return invalid('CMS signature')
  return token.encoded
}

export async function timestampSignature(signature: Uint8Array, authority: TimestampAuthority, signal: AbortSignal) {
  signal.throwIfAborted()
  const requestTime = Date.now()
  if (authority.certificate.byteLength > maxReplyBytes) return invalid('certificate size')
  const pinned = concatenate([authority.certificate])
  const imprint = new Uint8Array(await crypto.subtle.digest('SHA-256', concatenate([signature])))
  const nonce = positiveInteger(crypto.getRandomValues(new Uint8Array(16)))
  const request = sequence(one, sequence(sequence(oid(sha2[0].digest)), der(0x04, imprint)), nonce, der(0x01, Uint8Array.of(255)))
  signal.throwIfAborted()
  const reply = await authority.reply(request, signal)
  signal.throwIfAborted()
  const token = await verifyReply(reply, pinned, imprint, nonce, requestTime)
  signal.throwIfAborted()
  return token
}
