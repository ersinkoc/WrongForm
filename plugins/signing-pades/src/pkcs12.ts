import type { SigningIdentity } from './cades.js'
import { concatenate, oid, readCertificate, readElement } from './der.js'
import type { Element } from './der.js'

export const maxPkcs12Bytes = 44 * 1024

const data = '1.2.840.113549.1.7.1'
const encryptedData = '1.2.840.113549.1.7.6'
const shroudedKeyBag = '1.2.840.113549.1.12.10.1.2'
const certBag = '1.2.840.113549.1.12.10.1.3'
const localKeyId = '1.2.840.113549.1.9.21'
const x509 = '1.2.840.113549.1.9.22.1'
const aesCbcKeySizes = [
  ['2.16.840.1.101.3.4.1.2', 128],
  ['2.16.840.1.101.3.4.1.22', 192],
  ['2.16.840.1.101.3.4.1.42', 256],
] as const
const prfs = [
  ['1.2.840.113549.2.9', 'SHA-256'],
  ['1.2.840.113549.2.10', 'SHA-384'],
  ['1.2.840.113549.2.11', 'SHA-512'],
] as const
const namedCurves = [
  ['1.2.840.10045.3.1.7', 'P-256'],
  ['1.3.132.0.34', 'P-384'],
  ['1.3.132.0.35', 'P-521'],
] as const

function invalid(): never {
  throw new Error('Invalid or unsupported PKCS#12 structure')
}

function sameBytes(left: Uint8Array, right: Uint8Array) {
  return left.length === right.length && left.every((byte, index) => byte === right[index])
}

function isOid(element: Element | undefined, name: string) {
  return element?.tag === 0x06 && sameBytes(element.encoded, oid(name))
}

function value(element: Element | undefined, tag: number) {
  if (element?.tag !== tag) return invalid()
  return element.value
}

function single(bytes: Uint8Array) {
  const element = readElement(bytes, 0)
  if (element.end !== bytes.length) return invalid()
  return element
}

function children(element: Element | undefined, tag: number, min: number, max = min) {
  const bytes = value(element, tag)
  const result: Element[] = []
  for (let offset = 0; offset < bytes.length;) {
    if (result.length === max) return invalid()
    const field = readElement(bytes, offset)
    result.push(field)
    offset = field.end
  }
  if (result.length < min) return invalid()
  return result
}

function integer(field: Element | undefined) {
  const bytes = value(field, 0x02)
  const first = bytes[0] ?? 0
  if (bytes.length < 1 || bytes.length > 4 || first >= 128 ||
      (bytes.length > 1 && first === 0 && (bytes[1] ?? 0) < 128)) return invalid()
  return bytes.reduce((number, byte) => number * 256 + byte, 0)
}

function iterations(field: Element | undefined, max: number) {
  const count = integer(field)
  if (count < 1 || count > max) return invalid()
  return count
}

function saltBytes(field: Element | undefined) {
  const bytes = value(field, 0x04)
  if (bytes.length < 8 || bytes.length > 64) return invalid()
  return bytes
}

function requireNull(field: Element | undefined) {
  if (field && value(field, 0x05).length !== 0) return invalid()
}

function repeatToBlock(bytes: Uint8Array) {
  return Uint8Array.from({ length: 64 * Math.ceil(bytes.length / 64) }, (_, index) => bytes[index % bytes.length] ?? 0)
}

async function verifyMac(macData: Element, contents: Uint8Array, password: string, signal: AbortSignal) {
  const [digestInfo, salt, count] = children(macData, 0x30, 2, 3)
  const [algorithm, expected] = children(digestInfo, 0x30, 2)
  const [identifier, parameters] = children(algorithm, 0x30, 1, 2)
  if (!isOid(identifier, '2.16.840.1.101.3.4.2.1') || value(expected, 0x04).length !== 32) return invalid()
  requireNull(parameters)
  const rounds = count ? iterations(count, 100_000) : 1
  const bmpPassword = new Uint8Array(2 * (password.length + 1))
  const view = new DataView(bmpPassword.buffer)
  for (let index = 0; index < password.length; index++) view.setUint16(2 * index, password.charCodeAt(index))

  // The PKCS#12 MAC key is one SHA-256 digest block with diversifier 3.
  const repeatedPassword = repeatToBlock(bmpPassword)
  const seed = concatenate([new Uint8Array(64).fill(3), repeatToBlock(saltBytes(salt)), repeatedPassword])
  repeatedPassword.fill(0)
  bmpPassword.fill(0)
  let material = seed
  try {
    for (let round = 0; round < rounds; round++) {
      if (round % 64 === 0) signal.throwIfAborted()
      const next = new Uint8Array(await crypto.subtle.digest('SHA-256', material))
      material.fill(0)
      material = next
    }
    const key = await crypto.subtle.importKey('raw', material, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
    if (!await crypto.subtle.verify('HMAC', key, concatenate([value(expected, 0x04)]), concatenate([contents]))) {
      throw new Error('PKCS#12 integrity check failed')
    }
  } finally {
    material.fill(0)
  }
}

async function decrypt(algorithm: Element | undefined, ciphertext: Uint8Array, passwordKey: CryptoKey, signal: AbortSignal) {
  const [identifier, pbes2] = children(algorithm, 0x30, 2)
  if (!isOid(identifier, '1.2.840.113549.1.5.13')) return invalid()
  const [derivation, encryption] = children(pbes2, 0x30, 2)
  const [kdf, kdfParameters] = children(derivation, 0x30, 2)
  const [cipher, iv] = children(encryption, 0x30, 2)
  if (!isOid(kdf, '1.2.840.113549.1.5.12')) return invalid()
  const length = aesCbcKeySizes.find(([name]) => isOid(cipher, name))?.[1]
  const vector = value(iv, 0x04)
  if (!length || vector.length !== 16 || ciphertext.length < 16 || ciphertext.length % 16 !== 0) return invalid()
  const [salt, count, third, fourth] = children(kdfParameters, 0x30, 3, 4)
  if (fourth && integer(third) !== length / 8) return invalid()
  const [prfId, prfParameters] = children(fourth ?? third, 0x30, 1, 2)
  const hash = prfs.find(([name]) => isOid(prfId, name))?.[1]
  if (!hash) return invalid()
  requireNull(prfParameters)
  const key = await crypto.subtle.deriveKey({
    name: 'PBKDF2', hash, salt: concatenate([saltBytes(salt)]), iterations: iterations(count, 1_000_000),
  }, passwordKey, { name: 'AES-CBC', length }, false, ['decrypt'])
  signal.throwIfAborted()
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv: concatenate([vector]) }, key, concatenate([ciphertext])))
}

function contentInfo(element: Element | undefined) {
  const [identifier, content] = children(element, 0x30, 2)
  return { identifier, payload: single(value(content, 0xa0)) }
}

async function openSafe(element: Element, passwordKey: CryptoKey, signal: AbortSignal) {
  const { identifier, payload } = contentInfo(element)
  if (isOid(identifier, data)) return concatenate([value(payload, 0x04)])
  if (!isOid(identifier, encryptedData)) return invalid()
  const [version, encryptedContent] = children(payload, 0x30, 2)
  if (integer(version) !== 0) return invalid()
  const [type, algorithm, ciphertext] = children(encryptedContent, 0x30, 3)
  if (!isOid(type, data)) return invalid()
  return decrypt(algorithm, value(ciphertext, 0x80), passwordKey, signal)
}

function bagKeyId(attributes: Element | undefined) {
  let keyId: Uint8Array | undefined
  if (!attributes) return keyId
  for (const attr of children(attributes, 0x31, 0, 12)) {
    const [identifier, values] = children(attr, 0x30, 2)
    if (!isOid(identifier, localKeyId)) continue
    const id = value(children(values, 0x31, 1)[0], 0x04)
    if (keyId || id.length < 1 || id.length > 64) return invalid()
    keyId = concatenate([id])
  }
  return keyId
}

async function importPrivateKey(payload: Element, passwordKey: CryptoKey, signal: AbortSignal) {
  const [encryption, ciphertext] = children(payload, 0x30, 2)
  const key = await decrypt(encryption, value(ciphertext, 0x04), passwordKey, signal)
  try {
    const [version, algorithm, privateKey] = children(single(key), 0x30, 3)
    if (integer(version) !== 0 || !value(privateKey, 0x04).length) return invalid()
    const [identifier, parameters] = children(algorithm, 0x30, 1, 2)
    if (isOid(identifier, '1.2.840.113549.1.1.1')) {
      requireNull(parameters)
      const imported = await crypto.subtle.importKey('pkcs8', key, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
      if ((imported.algorithm as RsaHashedKeyAlgorithm).modulusLength < 2048) return invalid()
      return imported
    }
    const namedCurve = namedCurves.find(([name]) => isOid(parameters, name))?.[1]
    if (!namedCurve || !isOid(identifier, '1.2.840.10045.2.1')) return invalid()
    return await crypto.subtle.importKey('pkcs8', key, { name: 'ECDSA', namedCurve }, false, ['sign'])
  } finally {
    key.fill(0)
  }
}

export async function readPkcs12Identity(archive: Uint8Array, password: string, signal: AbortSignal): Promise<SigningIdentity> {
  signal.throwIfAborted()
  if (archive.length > maxPkcs12Bytes || password.length < 1 || password.length > 256) return invalid()
  const [version, authSafe, macData] = children(single(concatenate([archive])), 0x30, 2, 3)
  if (integer(version) !== 3) return invalid()
  if (!macData) throw new Error('PKCS#12 requires an integrity MAC')
  const { identifier, payload } = contentInfo(authSafe)
  if (!isOid(identifier, data)) return invalid()
  const contents = value(payload, 0x04)
  await verifyMac(macData, contents, password, signal)
  const passwordBytes = new TextEncoder().encode(password)
  const passwordKey = await crypto.subtle.importKey('raw', passwordBytes, 'PBKDF2', false, ['deriveKey'])
    .finally(() => passwordBytes.fill(0))
  const certificates: { certificate: Uint8Array; id: Uint8Array | undefined }[] = []
  let identity: { privateKey: CryptoKey; id: Uint8Array } | undefined
  for (const safe of children(single(contents), 0x30, 1, 4)) {
    const clear = await openSafe(safe, passwordKey, signal)
    try {
      for (const bag of children(single(clear), 0x30, 1, 12)) {
        const [type, container, attributes] = children(bag, 0x30, 2, 3)
        const id = bagKeyId(attributes)
        const item = single(value(container, 0xa0))
        if (isOid(type, shroudedKeyBag)) {
          if (identity || !id) return invalid()
          identity = { privateKey: await importPrivateKey(item, passwordKey, signal), id }
        } else if (isOid(type, certBag)) {
          const [certificateType, wrapped] = children(item, 0x30, 2)
          if (!isOid(certificateType, x509)) return invalid()
          const certificate = concatenate([value(single(value(wrapped, 0xa0)), 0x04)])
          readCertificate(certificate)
          certificates.push({ certificate, id })
        } else {
          return invalid()
        }
      }
    } finally {
      clear.fill(0)
    }
  }
  if (!identity) return invalid()
  const { privateKey, id } = identity
  const matches = certificates.filter(entry => entry.id && sameBytes(entry.id, id))
  const signer = matches[0]
  if (matches.length !== 1 || !signer) return invalid()
  signal.throwIfAborted()
  return { privateKey, certificate: signer.certificate, chain: certificates.filter(entry => entry !== signer).map(entry => entry.certificate) }
}
