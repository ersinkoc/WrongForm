import { expect, test } from 'vitest'
import { urlField } from './url.js'

test('accepts absolute web addresses and keeps the entered address as text', () => {
  const props = urlField.propsSchema.parse({})
  const value = urlField.valueSchema?.(props) ?? expect.unreachable('Expected the URL value schema')
  expect(props.protocols).toEqual(['https', 'http'])
  for (const address of ['https://example.test/jobs?team=design', 'http://localhost:3000/page', 'HTTPS://example.test/']) {
    expect(value.safeParse(address)).toMatchObject({ success: true, data: address })
  }
  for (const invalid of ['example.test', '//example.test', 'https:example.test', 'https://', 'https://example.test/a b', 'ftp://example.test/', 'javascript:example']) {
    expect(value.safeParse(invalid).success).toBe(false)
  }
  expect(urlField.normalize?.('  https://example.test/  ', props)).toBe('https://example.test/')
  expect(urlField.export?.cells('https://example.test/', props, 'en')).toEqual(['https://example.test/'])
})

test('enforces the configured protocols for submitted values', () => {
  const restricted = urlField.valueSchema?.(urlField.propsSchema.parse({ protocols: ['https'] }))
    ?? expect.unreachable('Expected the URL value schema')
  expect(restricted.safeParse('https://example.test').success).toBe(true)
  expect(restricted.safeParse('http://example.test').success).toBe(false)
  for (const protocols of [[], ['http', 'http'], ['ftp']]) {
    expect(urlField.propsSchema.safeParse({ protocols }).success).toBe(false)
  }
})
