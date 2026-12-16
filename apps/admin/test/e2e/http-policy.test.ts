import { createHash } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import { verifyPackagedAssets } from './http-policy.e2e.js'

const origin = new URL('https://forms.example.test')
const directory = '/_runtime/assets'
const entry = directory + '/index-fixture.js'
const shim = directory + '/es-module-shims-fixture.js'
const css = directory + '/index-fixture.css'
const nonce = 'fixture-nonce'
const content = new Map([[entry, 'export {}'], [shim, 'void 0'], [css, 'body {}']])
const digest = (body: string) => 'sha256-' + createHash('sha256').update(body).digest('base64')

test.each([true, false])('checks the respondent entry and shim against their declared integrity (%s)', async correct => {
  const document = `<link rel="stylesheet" href="${css}">
    <script nonce="${nonce}" data-entry="${entry}" data-entry-integrity="${digest('export {}')}"
      data-shim="${shim}" data-shim-integrity="${digest(correct ? 'void 0' : 'different')}" ></script>`
  const request = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, options) => {
    const path = new URL(String(input)).pathname
    const body = content.get(path)
    if (body === undefined) return new Response(null, { status: 404 })
    const fresh = new Headers(options?.headers).get('if-none-match') !== '"fixture"'
    return new Response(fresh ? body : null, { status: fresh ? 200 : 304, headers: {
      'content-type': path === css ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8',
      'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff', etag: '"fixture"',
    } })
  })
  try {
    const check = verifyPackagedAssets(origin, document, directory, nonce)
    if (correct) {
      await check
      expect(request.mock.calls.map(([url]) => new URL(String(url)).pathname))
        .toEqual([entry, entry, shim, shim, css, css])
    } else await expect(check).rejects.toThrow(shim)
  } finally { request.mockRestore() }
})
