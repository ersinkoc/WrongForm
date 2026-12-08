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
