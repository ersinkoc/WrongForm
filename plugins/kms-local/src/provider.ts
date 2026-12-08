import { v } from '@oxog/vld'
import type { KmsProviderDef } from '@wrongform/plugin-sdk'

const version = 1
const keyBytes = 32
const nonceBytes = 12
const tagBytes = 16
const encryptedBytes = keyBytes + tagBytes
const dataOffset = 1 + nonceBytes
const envelopeBytes = dataOffset + encryptedBytes
const masterReference = /^master:v([1-9][0-9]{0,9})$/u
const maxVersion = 2_147_483_647

const configSchema = v.strictObject({
  key: v.custom<Uint8Array>(value => value instanceof Uint8Array && value.byteLength === keyBytes),
  legacyScope: v.strictObject({
    tenantId: v.string().regex(/^tnt_[0-9A-HJKMNP-TV-Z]{26}$/u), version: v.number().int().min(1).max(maxVersion),
  }).exactOptional(),
})
type Config = v.infer<typeof configSchema>

function unavailable(): Error {
  return new Error('The local wrapping key is unavailable')
}

function additionalData(keyRef: string, scope: Config['legacyScope']): Uint8Array<ArrayBuffer> {
  if (typeof keyRef !== 'string' || keyRef.length === 0) throw unavailable()
  const encoder = new TextEncoder()
  if (!scope) return encoder.encode(JSON.stringify(['wrongform.kms-local', version, keyRef]))
  const masterVersion = Number(masterReference.exec(keyRef)?.[1])
  if (!Number.isSafeInteger(masterVersion) || masterVersion > maxVersion) throw unavailable()
  return encoder.encode(JSON.stringify(['wrongform.response-data-key', version, scope.tenantId, scope.version, masterVersion]))
}

async function wrappingKey(input: Uint8Array, usage: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  const key = Uint8Array.from(input)
  try {
    return await crypto.subtle.importKey('raw', key, 'AES-GCM', false, [usage])
  } finally { key.fill(0) }
}

export const localKmsProvider: KmsProviderDef<Config> = {
  name: 'local',
  configSchema,
  async wrap(dek, config, keyRef) {
    if (!(dek instanceof Uint8Array) || dek.byteLength !== keyBytes) throw unavailable()
    const value = Uint8Array.from(dek)
    try {
      const { key: raw, legacyScope } = configSchema.parse(config)
      const aad = additionalData(keyRef, legacyScope)
      const key = await wrappingKey(raw, 'encrypt')
      const iv = crypto.getRandomValues(new Uint8Array(nonceBytes))
      const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad, tagLength: tagBytes * 8 }, key, value))
      const envelope = new Uint8Array(envelopeBytes)
      envelope[0] = version
      envelope.set(iv, 1)
      if (legacyScope) {
        envelope.set(ciphertext.subarray(keyBytes), dataOffset)
        envelope.set(ciphertext.subarray(0, keyBytes), dataOffset + tagBytes)
      } else envelope.set(ciphertext, dataOffset)
      return envelope
    } catch { throw unavailable() } finally { value.fill(0) }
  },
  async unwrap(wrapped, config, keyRef) {
    if (!(wrapped instanceof Uint8Array) || wrapped.byteLength !== envelopeBytes || wrapped[0] !== version) throw unavailable()
    try {
      const { key: raw, legacyScope } = configSchema.parse(config)
      const aad = additionalData(keyRef, legacyScope)
      const key = await wrappingKey(raw, 'decrypt')
      const envelope = Uint8Array.from(wrapped)
      const iv = envelope.subarray(1, dataOffset)
      const ciphertext = envelope.subarray(dataOffset)
      if (legacyScope) {
        const tag = ciphertext.slice(0, tagBytes)
        ciphertext.copyWithin(0, tagBytes)
        ciphertext.set(tag, keyBytes)
      }
      return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad, tagLength: tagBytes * 8 }, key, ciphertext))
    } catch { throw unavailable() }
  },
}
