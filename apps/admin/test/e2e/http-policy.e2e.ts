import { expect } from '@playwright/test'

export async function verifyPackagedHttpPolicy(origin: URL, publicForm: URL) {
  const cases = [
    { url: new URL('/admin/login', origin), status: 200, document: true },
    { url: publicForm, status: 200, document: true },
    { url: new URL('/api/v1/me', origin), status: 401, document: false },
  ]
  const nonces = new Set<string>()
  for (const { url, status, document } of cases) {
    const response = await fetch(url, {
      headers: { Accept: document ? 'text/html' : 'application/json' },
      redirect: 'manual',
    })
    expect(response.status, url.pathname).toBe(status)
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    const policy = response.headers.get('content-security-policy') ?? ''
    expect(policy).toContain("frame-ancestors 'none'")
    expect(policy).toContain("object-src 'none'")
    expect(policy).not.toContain("'unsafe-inline'")
    expect(policy).not.toContain("'wasm-unsafe-eval'")
    const nonce = /script-src 'self' 'nonce-([^']+)'/.exec(policy)?.[1]
    if (!nonce) throw new Error('Missing script nonce for ' + url.pathname)
    expect(nonces.has(nonce)).toBe(false)
    nonces.add(nonce)
    if (document) {
      expect(response.headers.get('content-type')).toContain('text/html')
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(await response.text()).toContain(`nonce="${nonce}"`)
    } else {
      expect(response.headers.get('content-type')).toContain('application/problem+json')
      await response.body?.cancel()
    }
  }
}
