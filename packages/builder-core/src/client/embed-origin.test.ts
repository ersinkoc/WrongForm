import { expect, test } from 'vitest'
import { normalizeEmbedOrigin } from './embed-origin.js'

test('normalizes an allowed http or https origin', () => {
  expect(normalizeEmbedOrigin('https://example.com')).toBe('https://example.com')
  expect(normalizeEmbedOrigin('http://example.com')).toBe('http://example.com')
  expect(normalizeEmbedOrigin('https://example.com/')).toBe('https://example.com')
  expect(normalizeEmbedOrigin('HTTPS://Example.COM')).toBe('https://example.com')
  expect(normalizeEmbedOrigin('https://example.com:8443')).toBe('https://example.com:8443')
  expect(normalizeEmbedOrigin('https://xn--exmple-cua.com')).toBe('https://xn--exmple-cua.com')
})

test('rejects an origin that carries a path, query, fragment or credentials', () => {
  expect(normalizeEmbedOrigin('https://example.com/path')).toBeUndefined()
  expect(normalizeEmbedOrigin('https://example.com?q=1')).toBeUndefined()
  expect(normalizeEmbedOrigin('https://example.com#section')).toBeUndefined()
  expect(normalizeEmbedOrigin('https://user@example.com')).toBeUndefined()
})

test('rejects a scheme that is not http or https', () => {
  expect(normalizeEmbedOrigin('ftp://example.com')).toBeUndefined()
  expect(normalizeEmbedOrigin('javascript:alert(1)')).toBeUndefined()
  expect(normalizeEmbedOrigin('example.com')).toBeUndefined()
  expect(normalizeEmbedOrigin('')).toBeUndefined()
})

test('rejects a host that is not a plain hostname', () => {
  expect(normalizeEmbedOrigin('https://exa mple.com')).toBeUndefined()
  expect(normalizeEmbedOrigin('https://ex_ample.com')).toBeUndefined()
  expect(normalizeEmbedOrigin('https://[::1]')).toBeUndefined()
})

test('rejects an origin beyond the length limits', () => {
  expect(normalizeEmbedOrigin(`https://${'a'.repeat(253)}`)).toBe(`https://${'a'.repeat(253)}`)
  expect(normalizeEmbedOrigin(`https://${'a'.repeat(254)}`)).toBeUndefined()
  expect(normalizeEmbedOrigin(`https://example.com/${'a'.repeat(505)}`)).toBeUndefined()
})
