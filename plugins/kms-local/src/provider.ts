import { v } from '@oxog/vld'
import type { KmsProviderDef } from '@wrongform/plugin-sdk'

const version = 1
const keyBytes = 32
const nonceBytes = 12
const tagBytes = 16
const encryptedBytes = keyBytes + tagBytes
const envelopeBytes = 1 + nonceBytes + encryptedBytes

const configSchema = v.strictObject({
  key: v.custom<Uint8Array>(value => value instanceof Uint8Array && value.byteLength === keyBytes),
})
type Config = v.infer<typeof configSchema>

function unavailable(): Error {
  return new Error('The local wrapping key is unavailable')
}

function additionalData(keyRef: string): Uint8Array<ArrayBuffer> {
  if (typeof keyRef !== 'string' || keyRef.length === 0) throw unavailable()
  return new TextEncoder().encode(JSON.stringify(['wrongform.kms-local', version, keyRef]))
}

async function wrappingKey(config: Config, usage: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  const validated = configSchema.safeParse(config)
  if (!validated.success) throw unavailable()
  const key = Uint8Array.from(validated.data.key)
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
      const aad = additionalData(keyRef)
      const key = await wrappingKey(config, 'encrypt')
      const iv = crypto.getRandomValues(new Uint8Array(nonceBytes))
      const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad, tagLength: tagBytes * 8 }, key, value)
      const envelope = new Uint8Array(envelopeBytes)
      envelope[0] = version
      envelope.set(iv, 1)
      envelope.set(new Uint8Array(ciphertext), 1 + nonceBytes)
      return envelope
    } catch { throw unavailable() } finally { value.fill(0) }
  },
  async unwrap(wrapped, config, keyRef) {
    if (!(wrapped instanceof Uint8Array) || wrapped.byteLength !== envelopeBytes || wrapped[0] !== version) throw unavailable()
    try {
      const aad = additionalData(keyRef)
      const key = await wrappingKey(config, 'decrypt')
      const envelope = Uint8Array.from(wrapped)
      const iv = envelope.subarray(1, 1 + nonceBytes)
      const ciphertext = envelope.subarray(1 + nonceBytes)
      return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad, tagLength: tagBytes * 8 }, key, ciphertext))
    } catch { throw unavailable() }
  },
}
