import { expect, test } from 'vitest'
import { installationPublicUrlSchema, resolveInstallationPublicUrl } from './installation-public-url.js'

test('accepts HTTP(S) origins including explicit ports and IPv6', () => {
  expect(installationPublicUrlSchema.parse(' HTTPS://Forms.Example.Test:443/ ')).toBe('HTTPS://Forms.Example.Test:443/')
  expect(installationPublicUrlSchema.parse('http://[::1]:4185/')).toBe('http://[::1]:4185/')
})

test('rejects relative, unsupported, malformed and non-origin URLs', () => {
  for (const value of [
    '/admin/', 'file:///etc/hosts', 'https:example.test', 'http://[wrong]', 'https://user@example.test',
    'https://@example.test', 'https://example.test/path', 'https://example.test?', 'https://example.test#',
    'https://example.test\\', 'https://exa mple.test', 'https://' + 'x'.repeat(2_048),
  ]) {
    expect(installationPublicUrlSchema.safeParse(value).success).toBe(false)
  }
})

test('resolves a stored URL on each read and falls back only when no row exists', async () => {
  const fallback = new URL('http://localhost:3000')
  await expect(resolveInstallationPublicUrl({ async query() { return [] } }, fallback)).resolves.toBe(fallback)
  await expect(resolveInstallationPublicUrl({ async query() { return [{ public_url: 'https://example.test' }] } }, fallback))
    .resolves.toMatchObject({ origin: 'https://example.test' })
  await expect(resolveInstallationPublicUrl({ async query() { return [{ public_url: 'invalid' }] } }, fallback))
    .rejects.toMatchObject({ code: 'db.installation_public_url_invalid' })
})
