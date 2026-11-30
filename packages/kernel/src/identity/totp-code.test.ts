import { expect, test } from 'vitest'
import { encodeBase32, matchTotpCounter, totpCode } from './totp-code.js'

const seed = Buffer.from('12345678901234567890')

test.each([[59, '287082'], [1_111_111_109, '081804'], [1_111_111_111, '050471'], [20_000_000_000, '353130']] as const)(
  'matches the six-digit form of the RFC 6238 SHA-1 vectors at %s', (timestamp, expected) => {
    expect(totpCode(seed, Math.floor(timestamp / 30))).toBe(expected)
  },
)

test('only accepts the current step or one adjacent step newer than the recorded counter', () => {
  const time = 59_000
  expect(matchTotpCounter(seed, '287082', time, 0)).toBe(1)
  expect(matchTotpCounter(seed, '287082', time, 1)).toBeUndefined()
  expect(matchTotpCounter(seed, totpCode(seed, 0), time, -1)).toBe(0)
  expect(matchTotpCounter(seed, totpCode(seed, 2), time, -1)).toBe(2)
  expect(matchTotpCounter(seed, totpCode(seed, 3), time, -1)).toBeUndefined()
  expect(matchTotpCounter(seed, 'kurtarma', time, -1)).toBeUndefined()
})

test('encodes authenticator seeds using unpadded Base32', () => {
  expect(encodeBase32(Buffer.from('foo'))).toBe('MZXW6')
  expect(encodeBase32(seed)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
})
