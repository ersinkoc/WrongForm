import { expect, test } from 'vitest'
import { encodeBase32, matchTotpCounter, totpCode } from './totp-code.js'

const seed = Buffer.from('12345678901234567890')

test.each([[59, '287082'], [1_111_111_109, '081804'], [1_111_111_111, '050471'], [20_000_000_000, '353130']] as const)(
  'matches the six-digit form of the RFC 6238 SHA-1 vectors at %s', (timestamp, expected) => {
    expect(totpCode(seed, Math.floor(timestamp / 30))).toBe(expected)
  },
)

test('accepts a code only during its own 30-second step', () => {
  expect(matchTotpCounter(seed, '287082', 29_999, -1)).toBeUndefined()
  expect(matchTotpCounter(seed, '287082', 30_000, 0)).toBe(1)
  expect(matchTotpCounter(seed, '287082', 59_999, 0)).toBe(1)
  expect(matchTotpCounter(seed, '287082', 60_000, -1)).toBeUndefined()
  expect(matchTotpCounter(seed, totpCode(seed, 0), -1, -1)).toBeUndefined()
  expect(matchTotpCounter(seed, totpCode(seed, 0), 0, -1)).toBe(0)
})

test('rejects a used step and malformed codes in the current step', () => {
  expect(matchTotpCounter(seed, '287082', 59_000, 1)).toBeUndefined()
  expect(matchTotpCounter(seed, '287082', 59_000, 2)).toBeUndefined()
  expect(matchTotpCounter(seed, 'kurtarma', 59_000, -1)).toBeUndefined()
})

test('encodes authenticator seeds using unpadded Base32', () => {
  expect(encodeBase32(Buffer.from('foo'))).toBe('MZXW6')
  expect(encodeBase32(seed)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
})
