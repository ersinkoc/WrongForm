import { expect, test } from 'vitest'
import { localKmsProvider } from './provider.js'

const ref = 'private-key-reference'
const config = { key: new Uint8Array(32).fill(91) }
const dek = new Uint8Array(32).fill(48)
const unavailable = 'The local wrapping key is unavailable'

test('wraps and opens response keys without persisting or modifying the input keys', async () => {
  const first = await localKmsProvider.wrap(dek, config, ref)
  const second = await localKmsProvider.wrap(dek, config, ref)
  expect(first).toHaveLength(61)
  expect(first[0]).toBe(1)
  expect(first).not.toEqual(second)
  await expect(localKmsProvider.unwrap(first, config, ref)).resolves.toEqual(dek)
  await expect(localKmsProvider.unwrap(second, config, ref)).resolves.toEqual(dek)
  expect(config.key).toEqual(new Uint8Array(32).fill(91))
  expect(dek).toEqual(new Uint8Array(32).fill(48))
})

test('rejects incorrect keys, references, envelope formats and authentication tags with the same error', async () => {
  const wrapped = await localKmsProvider.wrap(dek, config, ref)
  const modified = wrapped.slice()
  modified[60] = (modified[60] ?? expect.unreachable('Expected the authentication tag')) ^ 1
  const otherVersion = wrapped.slice()
  otherVersion[0] = 2
  await expect(localKmsProvider.unwrap(wrapped, { key: new Uint8Array(32) }, ref)).rejects.toThrow(unavailable)
  await expect(localKmsProvider.unwrap(wrapped, config, 'different-reference')).rejects.toThrow(unavailable)
  await expect(localKmsProvider.unwrap(modified, config, ref)).rejects.toThrow(unavailable)
  await expect(localKmsProvider.unwrap(otherVersion, config, ref)).rejects.toThrow(unavailable)
  await expect(localKmsProvider.unwrap(wrapped.subarray(0, 60), config, ref)).rejects.toThrow(unavailable)
  await expect(localKmsProvider.wrap(dek, { key: new Uint8Array(31) }, ref)).rejects.toThrow(unavailable)
  await expect(localKmsProvider.wrap(dek.subarray(0, 31), config, ref)).rejects.toThrow(unavailable)
  await expect(localKmsProvider.wrap(dek, config, '')).rejects.toThrow(unavailable)
})

test('reads and writes the established PostgreSQL response key envelope with its original scope binding', async () => {
  const tenantId = 'tnt_' + '1'.repeat(26)
  const legacyScope = { tenantId, version: 5 }
  const local = { ...config, legacyScope }
  const keyRef = 'master:v2'
  const nonce = new Uint8Array(12).fill(35)
  const binding = new TextEncoder().encode(JSON.stringify(['wrongform.response-data-key', 1, tenantId, 5, 2]))
  const key = await crypto.subtle.importKey('raw', config.key, 'AES-GCM', false, ['encrypt', 'decrypt'])
  const fixture = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: binding }, key, dek))
  const earlier = new Uint8Array(61)
  earlier[0] = 1
  earlier.set(nonce, 1)
  earlier.set(fixture.subarray(32), 13)
  earlier.set(fixture.subarray(0, 32), 29)
  await expect(localKmsProvider.unwrap(earlier, local, keyRef)).resolves.toEqual(dek)
  const wrapped = Uint8Array.from(await localKmsProvider.wrap(dek, local, keyRef))
  const ciphertext = new Uint8Array(48)
  ciphertext.set(wrapped.subarray(29))
  ciphertext.set(wrapped.subarray(13, 29), 32)
  const opened = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: wrapped.subarray(1, 13), additionalData: binding }, key, ciphertext)
  expect(new Uint8Array(opened)).toEqual(dek)
  await expect(localKmsProvider.unwrap(wrapped, { ...local, legacyScope: { ...legacyScope, version: 6 } }, keyRef)).rejects.toThrow(unavailable)
  await expect(localKmsProvider.unwrap(wrapped, { ...local, legacyScope: { ...legacyScope, tenantId: 'tnt_' + '2'.repeat(26) } }, keyRef)).rejects.toThrow(unavailable)
  await expect(localKmsProvider.unwrap(wrapped, local, 'master:v3')).rejects.toThrow(unavailable)
  await expect(localKmsProvider.wrap(dek, local, 'master:v2147483648')).rejects.toThrow(unavailable)
})
