import { expect, test } from 'vitest'
import { createSessionTokens } from './session-tokens.js'

const master = Uint8Array.from({ length: 32 }, (_, index) => index)
const token = 'ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8'
const digest = 'cf0931e168b49e987503caf18af6fe253b6b3d82a81008c3e8e1ee67c7c8dc55'
// Independent HKDF-SHA-256 and HMAC-SHA-256 calculation over synthetic inputs.
const csrf = '-jGDoaL1UmYUX-TaOssjFI61leblcYz2UrmPYK0IqHw'

test('preserves the management session digest and CSRF derivation formats', () => {
  const tokens = createSessionTokens(master)
  expect(tokens.valid(token)).toBe(true)
  expect(tokens.digest(token)).toBe(digest)
  expect(tokens.csrf(token)).toBe(csrf)
  expect(tokens.matchesCsrf(token, csrf)).toBe(true)
  expect(tokens.matchesCsrf(tokens.create(), csrf)).toBe(false)
  expect(createSessionTokens(Uint8Array.from(master).reverse()).matchesCsrf(token, csrf)).toBe(false)
  expect(tokens.matchesCsrf(token, csrf.slice(1))).toBe(false)
})

test('issues canonical unpadded 32-byte credentials', () => {
  const tokens = createSessionTokens(master)
  const issued = tokens.create()
  const bytes = Buffer.from(issued, 'base64url')
  expect(bytes.byteLength).toBe(32)
  expect(bytes.toString('base64url')).toBe(issued)
  expect(tokens.valid(issued)).toBe(true)
  expect(tokens.valid(issued + '=')).toBe(false)
  expect(tokens.valid(token.slice(0, -1) + '9')).toBe(false)
})
