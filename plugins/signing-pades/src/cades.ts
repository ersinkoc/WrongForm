import { SigningIdentityUnavailableError } from '@wrongform/plugin-sdk'
import { concatenate, der, oid, ordered, positiveInteger, readCertificate, readCertificateValidity, sequence } from './der.js'
import { timestampSignature } from './timestamp.js'
import type { TimestampAuthority } from './timestamp.js'

const digestOids = { 'SHA-256': '2.16.840.1.101.3.4.2.1', 'SHA-384': '2.16.840.1.101.3.4.2.2', 'SHA-512': '2.16.840.1.101.3.4.2.3' } as const
const curves = {
  'P-256': { digest: 'SHA-256', signature: '1.2.840.10045.4.3.2' },
  'P-384': { digest: 'SHA-384', signature: '1.2.840.10045.4.3.3' },
  'P-521': { digest: 'SHA-512', signature: '1.2.840.10045.4.3.4' },
} as const
type Digest = keyof typeof digestOids
const contentTypeOid = '1.2.840.113549.1.7.1'
const signedDataOid = '1.2.840.113549.1.7.2'
const maxCertificateBytes = 24 * 1024
const one = Uint8Array.of(0x02, 0x01, 0x01)

export interface SigningIdentity {
  readonly certificate: Uint8Array
  readonly chain?: readonly Uint8Array[]
  readonly privateKey: CryptoKey
}

interface SigningAlgorithm {
  readonly digest: Digest
  readonly sign: AlgorithmIdentifier | EcdsaParams
  readonly import: RsaHashedImportParams | EcKeyImportParams
  readonly identifier: Uint8Array
  encode(signature: Uint8Array): Uint8Array
}

function chooseAlgorithm(key: CryptoKey): SigningAlgorithm {
  const { algorithm } = key
  if (key.type !== 'private' || !key.usages.includes('sign')) throw new Error('A private signing key is required')
  if (algorithm.name === 'RSASSA-PKCS1-v1_5') {
    const { modulusLength, hash } = algorithm as RsaHashedKeyAlgorithm
    const digest = hash.name
    if (modulusLength < 2048 || !(digest === 'SHA-256' || digest === 'SHA-384' || digest === 'SHA-512')) {
      throw new Error('The RSA signing key must use at least 2048 bits and SHA-256 or stronger')
    }
    return {
      digest, sign: algorithm.name, import: { name: algorithm.name, hash: digest },
      identifier: sequence(oid('1.2.840.113549.1.1.1'), der(0x05)), encode: (signature: Uint8Array) => signature,
    }
  }
  if (algorithm.name === 'ECDSA') {
    const { namedCurve } = algorithm as EcKeyAlgorithm
    if (!(namedCurve === 'P-256' || namedCurve === 'P-384' || namedCurve === 'P-521')) throw new Error('Unsupported ECDSA curve')
    const { digest, signature } = curves[namedCurve]
    return { digest, sign: { name: algorithm.name, hash: digest }, import: { name: algorithm.name, namedCurve },
      identifier: sequence(oid(signature)), encode: encodeEcdsaSignature }
  }
  throw new Error('Unsupported signing key algorithm')
}

function encodeEcdsaSignature(signature: Uint8Array) {
  const midpoint = signature.length / 2
  return sequence(positiveInteger(signature.subarray(0, midpoint)), positiveInteger(signature.subarray(midpoint)))
}

function attribute(name: string, value: Uint8Array) {
  return sequence(oid(name), der(0x31, value))
}

async function digest(name: Digest, data: readonly Uint8Array[]) {
  return new Uint8Array(await crypto.subtle.digest(name, concatenate(data)))
}

function inspectIdentity(identity: SigningIdentity) {
  const chain = identity.chain ?? []
  if ([identity.certificate, ...chain].reduce((size, entry) => size + entry.byteLength, 0) > maxCertificateBytes) {
    throw new Error('The signing certificate chain is too large')
  }
  const certificate = new Uint8Array(identity.certificate)
  const issuers = chain.map(entry => new Uint8Array(entry))
  const { serial, issuer, validity, publicKey } = readCertificate(certificate)
  for (const issuerCertificate of issuers) readCertificate(issuerCertificate)
  const algorithm = chooseAlgorithm(identity.privateKey)
  return { algorithm, certificate, issuers, serial, issuer, validity, publicKey }
}

async function signAndVerify(algorithm: SigningAlgorithm, privateKey: CryptoKey, verificationKey: CryptoKey, data: Uint8Array<ArrayBuffer>,
  signal: AbortSignal) {
  signal.throwIfAborted()
  const signature = new Uint8Array(await crypto.subtle.sign(algorithm.sign, privateKey, data))
  if (!await crypto.subtle.verify(algorithm.sign, verificationKey, signature, data)) {
    throw new SigningIdentityUnavailableError('The signing key does not match the signing certificate')
  }
  signal.throwIfAborted()
  return signature
}

export async function validateSigningIdentity(identity: SigningIdentity, at: Date, signal: AbortSignal) {
  signal.throwIfAborted()
  const { algorithm, validity, publicKey } = inspectIdentity(identity)
  requireValidCertificate(validity, at)
  const verificationKey = await crypto.subtle.importKey('spki', concatenate([publicKey]), algorithm.import, false, ['verify'])
  const challenge = new TextEncoder().encode('WrongForm PDF signing identity check')
  await signAndVerify(algorithm, identity.privateKey, verificationKey, challenge, signal)
}

function requireValidCertificate(validity: ReturnType<typeof readCertificate>['validity'], at: Date) {
  const time = at.getTime()
  try {
    const { start, end } = readCertificateValidity(validity)
    if (time >= start && time <= end) return
  } catch {
    throw new SigningIdentityUnavailableError('Signing certificate validity could not be read')
  }
  throw new SigningIdentityUnavailableError('Signing certificate is outside its validity period')
}

export async function createDetachedCadesSignature(ranges: readonly [Uint8Array, Uint8Array], identity: SigningIdentity, signal: AbortSignal,
  timestampAuthority?: TimestampAuthority, signedAt = new Date()) {
  signal.throwIfAborted()
  const { algorithm, certificate, issuers, serial, issuer, validity, publicKey } = inspectIdentity(identity)
  requireValidCertificate(validity, signedAt)
  const [messageDigest, certDigest, verificationKey] = await Promise.all([
    digest(algorithm.digest, ranges),
    digest('SHA-256', [certificate]),
    crypto.subtle.importKey('spki', concatenate([publicKey]), algorithm.import, false, ['verify']),
  ])
  const issuerAndSerial = sequence(issuer, serial)
  const certificateReference = sequence(der(0x04, certDigest), sequence(sequence(der(0xa4, issuer)), serial))
  const attributes = ordered([
    attribute('1.2.840.113549.1.9.3', oid(contentTypeOid)),
    attribute('1.2.840.113549.1.9.4', der(0x04, messageDigest)),
    attribute('1.2.840.113549.1.9.16.2.47', sequence(sequence(certificateReference))),
  ])
  // Sign the universal SET encoding, even though CMS carries the content under an implicit context tag.
  const signedAttributes = der(0x31, ...attributes)
  const signature = await signAndVerify(algorithm, identity.privateKey, verificationKey, signedAttributes, signal)
  const signatureValue = algorithm.encode(signature)
  const timestamp = timestampAuthority ? await timestampSignature(signatureValue, timestampAuthority, signal) : undefined
  const digestAlgorithm = sequence(oid(digestOids[algorithm.digest]))
  const signer = sequence(one, issuerAndSerial, digestAlgorithm, der(0xa0, ...attributes),
    algorithm.identifier, der(0x04, signatureValue),
    ...(timestamp ? [der(0xa1, attribute('1.2.840.113549.1.9.16.2.14', timestamp))] : []))
  const signedData = sequence(one, der(0x31, digestAlgorithm), sequence(oid(contentTypeOid)),
    der(0xa0, ...ordered([certificate, ...issuers])), der(0x31, signer))
  return sequence(oid(signedDataOid), der(0xa0, signedData))
}
