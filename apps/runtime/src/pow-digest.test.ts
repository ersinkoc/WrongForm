import { expect, test } from 'vitest'
import { createProofHasher } from './pow-digest.js'

const fixture = new Uint8Array(16).fill(77)

test('matches the native SHA-256 prefix for single-block challenges and big-endian nonces', async () => {
  const input = new Uint8Array(20)
  const words = new DataView(input.buffer)
  const prefixes = createProofHasher(fixture)
  input.set(fixture)
  for (const nonce of [0, 5770, 99_831, 0x8000_0000, 0xffff_ffff]) {
    words.setUint32(16, nonce)
    const reference = new DataView(await crypto.subtle.digest('SHA-256', input))
    expect(prefixes(nonce)).toBe(reference.getUint32(0))
  }
  expect(prefixes(5770) >>> 16).toBe(0)
})
