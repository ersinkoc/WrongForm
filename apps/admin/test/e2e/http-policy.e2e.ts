import { expect } from '@playwright/test'

const utf8 = new TextDecoder('utf-8', { fatal: true })

async function verifyPackagedAssets(origin: URL, document: string, directory: string) {
  const entries = [
    { attribute: /<script\b[^>]*\bsrc="([^"]+)"/g, mediaType: 'text/javascript' },
    { attribute: /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/g, mediaType: 'text/css' },
  ]
  for (const { attribute, mediaType } of entries) {
    const path = Array.from(document.matchAll(attribute), match => match[1]).find(src => src?.startsWith(`${directory}/`))
    if (!path) throw new Error(`Missing ${mediaType} entry under ${directory}`)

    const url = new URL(path, origin)
    const asset = await fetch(url, { redirect: 'manual' })
    expect(asset.status, path).toBe(200)
    expect(asset.headers.get('content-type'), path).toBe(`${mediaType}; charset=utf-8`)
    expect(asset.headers.get('x-content-type-options'), path).toBe('nosniff')
    const cacheControl = directory === '/admin/assets' ? 'public, no-cache' : 'public, max-age=31536000, immutable'
    expect(asset.headers.get('cache-control'), path).toBe(cacheControl)
    expect(utf8.decode(await asset.arrayBuffer()).length, path).toBeGreaterThan(0)
    const etag = asset.headers.get('etag')
    if (!etag) throw new Error('Missing asset ETag for ' + path)
    const unchanged = await fetch(url, { headers: { 'If-None-Match': etag }, redirect: 'manual' })
    expect(unchanged.status, path).toBe(304)
    expect(unchanged.headers.get('etag'), path).toBe(etag)
    expect(unchanged.headers.get('cache-control'), path).toBe(cacheControl)
  }
}

export async function verifyPackagedHttpPolicy(origin: URL, publicForm: URL, sessionCookie: string) {
  const cases = [
    { url: new URL('/admin/login', origin), status: 200, assetDirectory: '/admin/assets' },
    { url: publicForm, status: 200, assetDirectory: '/_runtime/assets' },
    { url: new URL('/api/v1/me', origin), status: 401 },
  ]
  const nonces = new Set<string>()
  for (const { url, status, assetDirectory } of cases) {
    const response = await fetch(url, {
      headers: { Accept: assetDirectory ? 'text/html' : 'application/json' },
      redirect: 'manual',
    })
    expect(response.status, url.pathname).toBe(status)
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    expect(response.headers.get('cache-control')).toBe('no-store')
    const policy = response.headers.get('content-security-policy') ?? ''
    expect(policy).toContain("frame-ancestors 'none'")
    expect(policy).toContain("object-src 'none'")
    expect(policy).not.toContain("'unsafe-inline'")
    expect(policy).not.toContain("'wasm-unsafe-eval'")
    const nonce = /script-src 'self' 'nonce-([^']+)'/.exec(policy)?.[1]
    if (!nonce) throw new Error('Missing script nonce for ' + url.pathname)
    expect(nonces.has(nonce)).toBe(false)
    nonces.add(nonce)
    if (assetDirectory) {
      expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
      const document = utf8.decode(await response.arrayBuffer())
      expect(document).toContain(`nonce="${nonce}"`)
      await verifyPackagedAssets(origin, document, assetDirectory)
    } else {
      expect(response.headers.get('content-type')).toContain('application/problem+json')
      await response.body?.cancel()
    }
  }
  for (const path of ['/admin/assets', '/_runtime/assets', '/_plugins']) {
    for (const directory of [path, `${path}/`]) {
      const response = await fetch(new URL(directory, origin), {
        headers: { Accept: 'text/html' }, redirect: 'manual',
      })
      expect(response.status, directory).toBe(404)
      await response.body?.cancel()
    }
  }

  const profile = new URL('/api/v1/me', origin)
  const foreignOrigin = 'https://other.example.test'
  const crossOriginCases: readonly (RequestInit & { url: URL; status: number })[] = [
    { url: profile, status: 200, headers: { Cookie: sessionCookie, Origin: foreignOrigin } },
    { url: publicForm, status: 200, headers: { Origin: 'null' } },
    { url: new URL('/embed.js', origin), status: 200, headers: { Origin: foreignOrigin } },
    { url: new URL('/api/public/v1/uploads', origin), status: 204, method: 'OPTIONS', headers: {
      Origin: foreignOrigin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'tus-resumable',
    } },
  ]
  for (const { url, status, ...options } of crossOriginCases) {
    const response = await fetch(url, { ...options, redirect: 'manual' })
    expect(response.status, url.pathname).toBe(status)
    expect([...response.headers.keys()].filter(name => name.startsWith('access-control-')), url.pathname).toEqual([])
    if (url.pathname.startsWith('/api/')) expect(response.headers.get('cache-control'), url.pathname).toBe('no-store')
    if (options.method === 'OPTIONS') expect(response.headers.get('tus-version')).toBe('1.0.0')
    await response.body?.cancel()
  }
}
