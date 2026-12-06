import { expect, test } from 'vitest'
import { createVerificationLogoUrls } from './verification-logo-url.js'

test('expires the signed logo and binds the signature to the verification code, file and checksum', () => {
  const links = createVerificationLogoUrls(new Uint8Array(32).fill(58))
  const now = new Date('2026-03-16T08:30:12Z')
  const scope = { code: '1ABCDEFGHJ', fileId: 'fil_fixture', sha256: 'a'.repeat(64) }
  const link = new URL(links.issue(scope, now), 'https://forms.example.test')
  expect(link.pathname).toBe('/api/public/v1/verify/1ABCDEFGHJ/logo')
  expect(links.verify(scope, link.searchParams, now)).toBe(true)
  expect(links.verify(scope, link.searchParams, new Date(now.getTime() + 299_000))).toBe(true)
  expect(links.verify(scope, link.searchParams, new Date(now.getTime() + 300_000))).toBe(false)
  expect(links.verify({ ...scope, code: '2ABCDEFGHJ' }, link.searchParams, now)).toBe(false)
  expect(links.verify({ ...scope, fileId: 'fil_other' }, link.searchParams, now)).toBe(false)
  expect(links.verify({ ...scope, sha256: 'b'.repeat(64) }, link.searchParams, now)).toBe(false)
})
